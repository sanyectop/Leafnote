use crate::{GraphData, Note, RoadmapProject};
use reqwest::{Client, Method, StatusCode, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

const CONFIG_FILE: &str = "webdav.json";
const SYNC_FORMAT: &str = "leafnote-webdav-sync";
const SYNC_VERSION: u32 = 2;
const MAX_REMOTE_BYTES: usize = 128 * 1024 * 1024;

/// 通用 WebDAV User-Agent：显式使用桌面客户端标识，避免空 UA / 库默认 UA 被网关或反代拒绝。
const STANDARD_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Leafnote/1.0 WebDAV";
/// 中科院数据胶囊仅接受 Zotero 8 客户端：回退时使用 Zotero 8.0 的 Firefox 系 UA。
const ZOTERO_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0 Zotero/8.0";
const STANDARD_DIR: &str = "leafnote/";
const STANDARD_FILE: &str = "leafnote/leafnote-sync.json";
const ZOTERO_DIR: &str = "zotero/";
const ZOTERO_FILE: &str = "zotero/leafnote-sync.json";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WebDavConfig {
    pub url: String,
    pub username: String,
    pub password: String,
    pub last_sync_at: Option<String>,
    pub last_mode: Option<String>,
    pub local_hash: Option<String>,
    pub remote_hash: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SyncWorkspace {
    pub id: String,
    pub title: String,
    #[serde(rename = "type")]
    pub workspace_type: String,
    pub description: String,
    pub created_at: String,
    pub updated_at: String,
    pub notes: Vec<Note>,
    pub active_note_id: Option<String>,
    pub roadmap_projects: Vec<RoadmapProject>,
    pub active_project_id: Option<String>,
    pub graph: GraphData,
}

/// 云端同步载荷：全部工作区的元数据与内容。
/// 同时保留旧版 v1 的单工作区字段，用于读取旧云端文件并在读取后归一化为 workspaces。
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SyncPayload {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_workspace_id: Option<String>,
    pub workspaces: Vec<SyncWorkspace>,
    // ---- 旧版 v1 字段（只读兼容，新载荷中省略） ----
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<Note>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_note_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub roadmap_projects: Vec<RoadmapProject>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub graph: Option<GraphData>,
}

impl SyncPayload {
    /// 将旧版单工作区载荷转换为一个默认工作区；新载荷保持不变。
    pub fn normalize_legacy(&mut self) {
        if self.workspaces.is_empty() {
            let has_legacy = !self.notes.is_empty()
                || !self.roadmap_projects.is_empty()
                || self.graph.is_some()
                || self.active_note_id.is_some()
                || self.active_project_id.is_some();
            if has_legacy {
                let workspace = SyncWorkspace {
                    id: "workspace-legacy".to_string(),
                    title: "我的工作区".to_string(),
                    workspace_type: "other".to_string(),
                    description: "由旧版云端同步数据迁移".to_string(),
                    created_at: "1970-01-01T00:00:00Z".to_string(),
                    updated_at: "1970-01-01T00:00:00Z".to_string(),
                    notes: std::mem::take(&mut self.notes),
                    active_note_id: self.active_note_id.take(),
                    roadmap_projects: std::mem::take(&mut self.roadmap_projects),
                    active_project_id: self.active_project_id.take(),
                    graph: self.graph.take().unwrap_or_default(),
                };
                self.workspaces.push(workspace);
                self.active_workspace_id = Some("workspace-legacy".to_string());
            }
        }
        self.notes.clear();
        self.active_note_id = None;
        self.roadmap_projects.clear();
        self.active_project_id = None;
        self.graph = None;
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteSyncFile {
    format: String,
    version: u32,
    updated_at: String,
    payload: SyncPayload,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSummary {
    pub workspaces: usize,
    pub notes: usize,
    pub projects: usize,
    pub milestones: usize,
    pub nodes: usize,
    pub latest_updated_at: Option<String>,
}

fn accumulate_sync_counts<'a>(
    stamps: &mut Vec<&'a str>,
    notes: &'a [Note],
    projects: &'a [RoadmapProject],
    nodes: &'a [crate::GraphNode],
    workspace_updated_at: Option<&'a str>,
    note_count: &mut usize,
    project_count: &mut usize,
    milestone_count: &mut usize,
    node_count: &mut usize,
) {
    if let Some(stamp) = workspace_updated_at {
        if !stamp.is_empty() {
            stamps.push(stamp);
        }
    }
    *note_count += notes.len();
    for note in notes {
        stamps.push(note.updated_at.as_str());
    }
    *project_count += projects.len();
    for project in projects {
        stamps.push(project.updated_at.as_str());
        *milestone_count += project.milestones.len();
        for milestone in &project.milestones {
            stamps.push(milestone.updated_at.as_str());
        }
    }
    *node_count += nodes.len();
    for node in nodes {
        stamps.push(node.updated_at.as_str());
    }
}

impl SyncSummary {
    fn from_payload(payload: &SyncPayload) -> Self {
        let mut stamps: Vec<&str> = Vec::new();
        let mut note_count = 0usize;
        let mut project_count = 0usize;
        let mut milestone_count = 0usize;
        let mut node_count = 0usize;

        let workspace_count;
        if !payload.workspaces.is_empty() {
            workspace_count = payload.workspaces.len();
            for workspace in &payload.workspaces {
                accumulate_sync_counts(
                    &mut stamps,
                    &workspace.notes,
                    &workspace.roadmap_projects,
                    &workspace.graph.nodes,
                    Some(workspace.updated_at.as_str()),
                    &mut note_count,
                    &mut project_count,
                    &mut milestone_count,
                    &mut node_count,
                );
            }
        } else if !payload.notes.is_empty()
            || !payload.roadmap_projects.is_empty()
            || payload.graph.is_some()
        {
            workspace_count = 1;
            let graph_nodes = payload
                .graph
                .as_ref()
                .map(|graph| graph.nodes.as_slice())
                .unwrap_or(&[]);
            accumulate_sync_counts(
                &mut stamps,
                &payload.notes,
                &payload.roadmap_projects,
                graph_nodes,
                None,
                &mut note_count,
                &mut project_count,
                &mut milestone_count,
                &mut node_count,
            );
        } else {
            workspace_count = 0;
        }

        let latest_updated_at = stamps
            .into_iter()
            .filter(|stamp| !stamp.is_empty())
            .max()
            .map(str::to_string);
        Self {
            workspaces: workspace_count,
            notes: note_count,
            projects: project_count,
            milestones: milestone_count,
            nodes: node_count,
            latest_updated_at,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavTestResult {
    pub mode: String,
    pub endpoint: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavSyncResult {
    pub action: String,
    pub mode: String,
    pub synced_at: Option<String>,
    pub payload: Option<SyncPayload>,
    pub local: Option<SyncSummary>,
    pub remote: Option<SyncSummary>,
    pub remote_updated_at: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Standard,
    Zotero,
}

impl Mode {
    fn as_str(self) -> &'static str {
        match self {
            Mode::Standard => "standard",
            Mode::Zotero => "zotero",
        }
    }

    fn user_agent(self) -> &'static str {
        match self {
            Mode::Standard => STANDARD_UA,
            Mode::Zotero => ZOTERO_UA,
        }
    }

    fn dir_path(self) -> &'static str {
        match self {
            Mode::Standard => STANDARD_DIR,
            Mode::Zotero => ZOTERO_DIR,
        }
    }

    fn file_path(self) -> &'static str {
        match self {
            Mode::Standard => STANDARD_FILE,
            Mode::Zotero => ZOTERO_FILE,
        }
    }
}

struct DavClient {
    base: Url,
    username: String,
    password: String,
    standard_client: Client,
    zotero_client: Client,
}

impl DavClient {
    fn new(base: Url, username: String, password: String) -> Result<Self, String> {
        let standard_client = build_http_client(Mode::Standard)?;
        let zotero_client = build_http_client(Mode::Zotero)?;
        Ok(Self {
            base,
            username,
            password,
            standard_client,
            zotero_client,
        })
    }

    fn client(&self, mode: Mode) -> &Client {
        match mode {
            Mode::Standard => &self.standard_client,
            Mode::Zotero => &self.zotero_client,
        }
    }

    fn url_for(&self, rel: &str) -> Result<Url, String> {
        self.base
            .join(rel)
            .map_err(|err| format!("无法构造远程地址：{err}"))
    }

    async fn request(
        &self,
        mode: Mode,
        method: Method,
        url: Url,
        depth: Option<&str>,
        content_type: Option<&str>,
        body: Option<String>,
    ) -> Result<reqwest::Response, String> {
        let mut req = self
            .client(mode)
            .request(method, url)
            .basic_auth(&self.username, Some(&self.password))
            .header("Accept", "*/*");
        if let Some(depth) = depth {
            req = req.header("Depth", depth);
        }
        if let Some(content_type) = content_type {
            req = req.header("Content-Type", content_type);
        }
        if let Some(body) = body {
            req = req.body(body);
        }
        req.send().await.map_err(|error| describe_request_error(&error))
    }
}

fn build_http_client(mode: Mode) -> Result<Client, String> {
    Client::builder()
        .user_agent(mode.user_agent())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|err| format!("初始化网络客户端失败：{err}"))
}

fn describe_request_error(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "连接超时，请检查网络或服务器地址".to_string()
    } else if error.is_connect() {
        "无法连接到服务器，请检查服务器地址与网络".to_string()
    } else if error.is_redirect() {
        "服务器重定向次数过多，请检查服务器地址".to_string()
    } else {
        format!("网络请求失败：{error}")
    }
}

fn status_error_message(status: StatusCode, body: &str) -> String {
    match status.as_u16() {
        401 => "用户名或密码错误（401）".to_string(),
        403 => {
            let lower = body.to_lowercase();
            if lower.contains("client type") || body.contains("客户端类型") {
                "服务器拒绝了当前客户端类型（403 Client type mismatch）".to_string()
            } else {
                "没有权限访问该 WebDAV 地址（403）".to_string()
            }
        }
        404 => "远程路径不存在，请检查服务器地址（404）".to_string(),
        405 => "服务器不支持该 WebDAV 操作（405）".to_string(),
        409 => "远程目录不存在或父目录缺失（409）".to_string(),
        423 => "云端文件被锁定（423）".to_string(),
        507 => "云端存储空间不足（507）".to_string(),
        code if status.is_server_error() => format!("云端服务暂时异常（{code}）"),
        code => {
            let snippet = body.trim();
            if !snippet.is_empty() && snippet.len() <= 120 && !snippet.contains('<') {
                format!("同步请求失败（{code}）：{snippet}")
            } else {
                format!("同步请求失败（{code}）")
            }
        }
    }
}

fn dav_method(name: &str) -> Result<Method, String> {
    Method::from_bytes(name.as_bytes()).map_err(|_| format!("无法构造 WebDAV 请求方法：{name}"))
}

fn now_iso() -> String {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
}

fn payload_hash(payload: &SyncPayload) -> Result<String, String> {
    let json = serde_json::to_string(payload).map_err(|err| format!("序列化同步数据失败：{err}"))?;
    let mut hasher = Sha256::new();
    hasher.update(json.as_bytes());
    Ok(format!("{:x}", hasher.finalize()))
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("无法定位应用数据目录：{err}"))?;
    Ok(dir.join(CONFIG_FILE))
}

fn load_config(app: &AppHandle) -> Option<WebDavConfig> {
    let path = config_path(app).ok()?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<WebDavConfig>(&raw).ok()
}

fn save_config_file(app: &AppHandle, config: &WebDavConfig) -> Result<(), String> {
    let path = config_path(app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|err| format!("无法创建数据目录：{err}"))?;
    }
    let json = serde_json::to_string_pretty(config)
        .map_err(|err| format!("序列化 WebDAV 配置失败：{err}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json.as_bytes()).map_err(|err| format!("写入 WebDAV 配置失败：{err}"))?;
    if fs::rename(&tmp, &path).is_err() {
        let _ = fs::remove_file(&path);
        fs::rename(&tmp, &path).map_err(|err| format!("保存 WebDAV 配置失败：{err}"))?;
    }
    Ok(())
}

fn normalize_base_url(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("请填写 WebDAV 服务器地址".to_string());
    }
    let mut url = Url::parse(trimmed)
        .map_err(|_| "服务器地址格式无效，请输入完整的 http(s):// 地址".to_string())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("服务器地址需以 http:// 或 https:// 开头".to_string());
    }
    if url.host_str().is_none() {
        return Err("服务器地址缺少主机名".to_string());
    }
    // 剔除地址中可能误填的账号信息与查询参数，认证统一由 Basic Auth 处理。
    if !url.username().is_empty() || url.password().is_some() {
        let _ = url.set_username("");
        let _ = url.set_password(None);
    }
    url.set_query(None);
    url.set_fragment(None);
    let mut path = url.path().to_string();
    if path.is_empty() {
        path.push('/');
    } else if !path.ends_with('/') {
        path.push('/');
    }
    url.set_path(&path);
    Ok(url.to_string())
}

fn validate_credentials(username: &str, password: &str) -> Result<(), String> {
    if username.trim().is_empty() {
        return Err("请填写 WebDAV 用户名".to_string());
    }
    if password.is_empty() {
        return Err("请填写 WebDAV 密码".to_string());
    }
    Ok(())
}

/// 优先使用标准 WebDAV 协议与通用 UA 探测服务器；
/// 若返回 403（如中科院数据胶囊的客户端类型校验），自动回退到 Zotero 8.0 兼容 UA 复测。
async fn connect_and_probe(
    normalized_base: &str,
    username: String,
    password: String,
) -> Result<(DavClient, Mode), String> {
    let base = Url::parse(normalized_base).map_err(|_| "服务器地址格式无效".to_string())?;
    let dav = DavClient::new(base.clone(), username, password)?;
    let propfind = dav_method("PROPFIND")?;

    let standard_resp = dav
        .request(Mode::Standard, propfind.clone(), base.clone(), Some("0"), None, None)
        .await?;
    let standard_status = standard_resp.status();
    if standard_status.is_success() {
        return Ok((dav, Mode::Standard));
    }
    let standard_body = standard_resp.text().await.unwrap_or_default();

    if standard_status == StatusCode::FORBIDDEN {
        let zotero_resp = dav
            .request(Mode::Zotero, propfind, base, Some("0"), None, None)
            .await?;
        let zotero_status = zotero_resp.status();
        if zotero_status.is_success() {
            return Ok((dav, Mode::Zotero));
        }
        let zotero_body = zotero_resp.text().await.unwrap_or_default();
        return Err(status_error_message(zotero_status, &zotero_body));
    }

    Err(status_error_message(standard_status, &standard_body))
}

async fn ensure_dir(dav: &DavClient, mode: Mode) -> Result<(), String> {
    let dir = dav.url_for(mode.dir_path())?;
    let mkcol = dav_method("MKCOL")?;
    let resp = dav
        .request(mode, mkcol, dir.clone(), None, None, None)
        .await?;
    let status = resp.status();
    if status.is_success() || status == StatusCode::METHOD_NOT_ALLOWED {
        return Ok(());
    }
    let mkcol_body = resp.text().await.unwrap_or_default();
    // 部分服务端对已存在的目录返回非 405 状态，用 PROPFIND 再确认一次。
    if let Ok(propfind) = dav_method("PROPFIND") {
        if let Ok(probe) = dav
            .request(mode, propfind, dir, Some("0"), None, None)
            .await
        {
            if probe.status().is_success() {
                return Ok(());
            }
        }
    }
    Err(status_error_message(status, &mkcol_body))
}

async fn fetch_remote(dav: &DavClient, mode: Mode) -> Result<Option<(RemoteSyncFile, String)>, String> {
    let url = dav.url_for(mode.file_path())?;
    let resp = dav.request(mode, Method::GET, url, None, None, None).await?;
    let status = resp.status();
    if status == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(status_error_message(status, &body));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|err| format!("读取云端同步数据失败：{err}"))?;
    if bytes.len() > MAX_REMOTE_BYTES {
        return Err("云端同步文件过大，已停止读取".to_string());
    }
    let text = String::from_utf8(bytes.to_vec())
        .map_err(|_| "云端同步文件不是有效的 UTF-8 文本".to_string())?;
    let mut file: RemoteSyncFile = serde_json::from_str(&text)
        .map_err(|_| "云端文件格式无法识别，可能不是 Leafnote 同步文件".to_string())?;
    if file.format != SYNC_FORMAT {
        return Err("云端文件不是 Leafnote 同步文件".to_string());
    }
    if file.version > SYNC_VERSION {
        return Err("云端文件由更新版本的 Leafnote 创建，当前版本无法读取".to_string());
    }
    file.payload.normalize_legacy();
    let hash = payload_hash(&file.payload)?;
    Ok(Some((file, hash)))
}

async fn upload_remote(dav: &DavClient, mode: Mode, payload: &SyncPayload) -> Result<(), String> {
    ensure_dir(dav, mode).await?;
    let url = dav.url_for(mode.file_path())?;
    let make_body = || -> Result<String, String> {
        let file = RemoteSyncFile {
            format: SYNC_FORMAT.to_string(),
            version: SYNC_VERSION,
            updated_at: now_iso(),
            payload: payload.clone(),
        };
        serde_json::to_string_pretty(&file).map_err(|err| format!("序列化同步数据失败：{err}"))
    };

    let resp = dav
        .request(
            mode,
            Method::PUT,
            url.clone(),
            None,
            Some("application/json; charset=utf-8"),
            Some(make_body()?),
        )
        .await?;
    let status = resp.status();
    if status.is_success() {
        return Ok(());
    }
    if status == StatusCode::NOT_FOUND || status == StatusCode::CONFLICT {
        // 少数服务端需要目录刚创建后重试一次写入。
        let _ = ensure_dir(dav, mode).await;
        let retry = dav
            .request(
                mode,
                Method::PUT,
                url,
                None,
                Some("application/json; charset=utf-8"),
                Some(make_body()?),
            )
            .await?;
        let retry_status = retry.status();
        if retry_status.is_success() {
            return Ok(());
        }
        let retry_body = retry.text().await.unwrap_or_default();
        return Err(status_error_message(retry_status, &retry_body));
    }
    let body = resp.text().await.unwrap_or_default();
    Err(status_error_message(status, &body))
}

async fn perform_sync(
    mut config: WebDavConfig,
    mut payload: SyncPayload,
    force: Option<&str>,
) -> Result<(WebDavSyncResult, WebDavConfig), String> {
    payload.normalize_legacy();
    let normalized = normalize_base_url(&config.url)?;
    config.url = normalized.clone();
    let (dav, mode) = connect_and_probe(
        &normalized,
        config.username.clone(),
        config.password.clone(),
    )
    .await?;
    let local_hash = payload_hash(&payload)?;
    let local_summary = SyncSummary::from_payload(&payload);
    let mode_str = mode.as_str().to_string();

    if force == Some("local") {
        upload_remote(&dav, mode, &payload).await?;
        let synced_at = now_iso();
        config.local_hash = Some(local_hash.clone());
        config.remote_hash = Some(local_hash);
        config.last_sync_at = Some(synced_at.clone());
        config.last_mode = Some(mode_str.clone());
        config.last_error = None;
        return Ok((
            WebDavSyncResult {
                action: "uploaded".to_string(),
                mode: mode_str,
                synced_at: Some(synced_at),
                payload: None,
                local: Some(local_summary),
                remote: None,
                remote_updated_at: None,
            },
            config,
        ));
    }

    let remote = fetch_remote(&dav, mode).await?;
    let Some((remote_file, remote_hash)) = remote else {
        if force == Some("remote") {
            return Err("云端还没有可用的同步数据".to_string());
        }
        upload_remote(&dav, mode, &payload).await?;
        let synced_at = now_iso();
        config.local_hash = Some(local_hash.clone());
        config.remote_hash = Some(local_hash);
        config.last_sync_at = Some(synced_at.clone());
        config.last_mode = Some(mode_str.clone());
        config.last_error = None;
        return Ok((
            WebDavSyncResult {
                action: "uploaded".to_string(),
                mode: mode_str,
                synced_at: Some(synced_at),
                payload: None,
                local: Some(local_summary),
                remote: None,
                remote_updated_at: None,
            },
            config,
        ));
    };

    let remote_summary = SyncSummary::from_payload(&remote_file.payload);
    let remote_updated_at = Some(remote_file.updated_at.clone());

    if force == Some("remote") {
        let synced_at = now_iso();
        config.local_hash = Some(remote_hash.clone());
        config.remote_hash = Some(remote_hash);
        config.last_sync_at = Some(synced_at.clone());
        config.last_mode = Some(mode_str.clone());
        config.last_error = None;
        return Ok((
            WebDavSyncResult {
                action: "downloaded".to_string(),
                mode: mode_str,
                synced_at: Some(synced_at),
                payload: Some(remote_file.payload),
                local: Some(local_summary),
                remote: Some(remote_summary),
                remote_updated_at,
            },
            config,
        ));
    }

    if local_hash == remote_hash {
        let synced_at = now_iso();
        config.local_hash = Some(local_hash.clone());
        config.remote_hash = Some(local_hash);
        config.last_sync_at = Some(synced_at.clone());
        config.last_mode = Some(mode_str.clone());
        config.last_error = None;
        return Ok((
            WebDavSyncResult {
                action: "up_to_date".to_string(),
                mode: mode_str,
                synced_at: Some(synced_at),
                payload: None,
                local: Some(local_summary),
                remote: Some(remote_summary),
                remote_updated_at,
            },
            config,
        ));
    }

    let has_base = config.local_hash.is_some() && config.remote_hash.is_some();
    let local_changed = !has_base || config.local_hash.as_deref() != Some(local_hash.as_str());
    let remote_changed = !has_base || config.remote_hash.as_deref() != Some(remote_hash.as_str());

    if local_changed && !remote_changed {
        upload_remote(&dav, mode, &payload).await?;
        let synced_at = now_iso();
        config.local_hash = Some(local_hash.clone());
        config.remote_hash = Some(local_hash);
        config.last_sync_at = Some(synced_at.clone());
        config.last_mode = Some(mode_str.clone());
        config.last_error = None;
        return Ok((
            WebDavSyncResult {
                action: "uploaded".to_string(),
                mode: mode_str,
                synced_at: Some(synced_at),
                payload: None,
                local: Some(local_summary),
                remote: None,
                remote_updated_at,
            },
            config,
        ));
    }

    if !local_changed && remote_changed {
        let synced_at = now_iso();
        config.local_hash = Some(remote_hash.clone());
        config.remote_hash = Some(remote_hash);
        config.last_sync_at = Some(synced_at.clone());
        config.last_mode = Some(mode_str.clone());
        config.last_error = None;
        return Ok((
            WebDavSyncResult {
                action: "downloaded".to_string(),
                mode: mode_str,
                synced_at: Some(synced_at),
                payload: Some(remote_file.payload),
                local: Some(local_summary),
                remote: Some(remote_summary),
                remote_updated_at,
            },
            config,
        ));
    }

    // 本地与云端都相对上次同步发生了改动，或首次同步时两端内容不一致：交给用户选择。
    Ok((
        WebDavSyncResult {
            action: "conflict".to_string(),
            mode: mode_str,
            synced_at: None,
            payload: None,
            local: Some(local_summary),
            remote: Some(remote_summary),
            remote_updated_at,
        },
        config,
    ))
}

#[tauri::command]
pub fn webdav_get_config(app: AppHandle) -> Option<WebDavConfig> {
    load_config(&app)
}

#[tauri::command]
pub fn webdav_save_config(
    app: AppHandle,
    url: String,
    username: String,
    password: String,
) -> Result<WebDavConfig, String> {
    let normalized = normalize_base_url(&url)?;
    let username = username.trim().to_string();
    validate_credentials(&username, &password)?;
    let old = load_config(&app);
    let mut next = old.clone().unwrap_or_default();
    let credentials_changed = old
        .as_ref()
        .map(|config| {
            config.url != normalized || config.username != username || config.password != password
        })
        .unwrap_or(true);
    next.url = normalized;
    next.username = username;
    next.password = password;
    if credentials_changed {
        next.last_sync_at = None;
        next.last_mode = None;
        next.local_hash = None;
        next.remote_hash = None;
        next.last_error = None;
    }
    save_config_file(&app, &next)?;
    Ok(next)
}

#[tauri::command]
pub fn webdav_clear_config(app: AppHandle) -> Result<(), String> {
    let path = config_path(&app)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("清除 WebDAV 配置失败：{err}")),
    }
}

#[tauri::command]
pub async fn webdav_test(
    url: String,
    username: String,
    password: String,
) -> Result<WebDavTestResult, String> {
    let normalized = normalize_base_url(&url)?;
    let username = username.trim().to_string();
    validate_credentials(&username, &password)?;
    let (dav, mode) = connect_and_probe(&normalized, username, password).await?;
    let endpoint = dav.url_for(mode.file_path())?.to_string();
    Ok(WebDavTestResult {
        mode: mode.as_str().to_string(),
        endpoint,
    })
}

#[tauri::command]
pub async fn webdav_sync(
    app: AppHandle,
    payload: SyncPayload,
    force: Option<String>,
) -> Result<WebDavSyncResult, String> {
    let mut config = load_config(&app).ok_or_else(|| "请先配置 WebDAV 云同步".to_string())?;
    if config.url.is_empty() || config.username.is_empty() || config.password.is_empty() {
        return Err("请先配置 WebDAV 云同步".to_string());
    }
    match perform_sync(config.clone(), payload, force.as_deref()).await {
        Ok((result, updated)) => {
            save_config_file(&app, &updated)?;
            Ok(result)
        }
        Err(err) => {
            config.last_error = Some(err.clone());
            let _ = save_config_file(&app, &config);
            Err(err)
        }
    }
}
