use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

mod webdav;
mod workspaces;

pub const DEFAULT_SHORTCUT: &str = "Ctrl+Alt+R";

fn default_shortcut() -> String {
    DEFAULT_SHORTCUT.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    Light,
    Dark,
    Auto,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum EditorSize {
    Sm,
    #[default]
    Md,
    Lg,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MilestoneStatus {
    #[default]
    Todo,
    Doing,
    Done,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    #[default]
    Idea,
    Action,
    Resource,
    Question,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum CloseAction {
    #[default]
    Ask,
    Tray,
    Quit,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: Theme,
    pub editor_size: EditorSize,
    pub always_on_top: bool,
    #[serde(default = "default_shortcut")]
    pub shortcut: String,
    pub close_action: CloseAction,
    pub silent_start: bool,
    pub auto_start: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::default(),
            editor_size: EditorSize::default(),
            always_on_top: false,
            shortcut: default_shortcut(),
            close_action: CloseAction::default(),
            silent_start: false,
            auto_start: false,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SlotOrientation {
    #[default]
    Vertical,
    Horizontal,
}

/// 当前已成功注册到系统的全局快捷键。
#[derive(Default)]
struct ShortcutRegistry {
    current: Mutex<Option<String>>,
}

/// 通知前端显示一条新的问候语（打开软件、托盘唤出、快捷键呼出或再次打开时触发）。
fn emit_greeting(app: &AppHandle) {
    let _ = app.emit("leafnote://greeting", ());
}

/// 唤出主窗口：兼容从托盘隐藏、最小化与后台驻留状态恢复，并触发问候语。
fn reveal_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        emit_greeting(app);
    }
}

/// 全局快捷键触发时：
/// - 窗口当前可见（未最小化）：立即隐藏到系统托盘，应用继续后台常驻；
/// - 窗口已隐藏或被最小化：立即显示并聚焦。
fn toggle_main_window(app: &AppHandle, window: &WebviewWindow) {
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);

    if visible && !minimized {
        let _ = window.hide();
        return;
    }

    reveal_main_window(app);
}

/// 创建系统托盘（任务栏通知区域）图标与右键菜单。
fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "tray-show", "显示 Leafnote", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray-quit", "退出 Leafnote", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show_item, &separator, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id("leafnote-tray")
        .tooltip("Leafnote · 随手记")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => reveal_main_window(app),
            "tray-quit" => {
                // 交给前端先落盘再退出，避免后台隐藏时丢失最后的编辑。
                let _ = app.emit("leafnote://quit-requested", ());
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => reveal_main_window(tray.app_handle()),
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Note {
    pub id: String,
    pub title: String,
    pub content: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Milestone {
    pub id: String,
    pub title: String,
    pub content: String,
    pub status: MilestoneStatus,
    pub target_date: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct RoadmapProject {
    pub id: String,
    pub title: String,
    pub milestones: Vec<Milestone>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GraphNode {
    pub id: String,
    pub title: String,
    pub content: String,
    pub kind: NodeKind,
    pub x: f64,
    pub y: f64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GraphEdge {
    pub id: String,
    pub from: String,
    pub to: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GraphData {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub pan_x: f64,
    pub pan_y: f64,
    pub slot_orientation: SlotOrientation,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WorkspaceMeta {
    pub id: String,
    /// 「文档\Leafnote Workspaces」下的工作区文件夹名。
    pub folder: String,
    pub title: String,
    #[serde(rename = "type")]
    pub workspace_type: String,
    pub description: String,
    pub created_at: String,
    pub updated_at: String,
}

/// 工作区文件夹内 leafnote.json 保存的内容（沿用原有内容结构，不含全局设置）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WorkspaceContent {
    pub version: u32,
    pub notes: Vec<Note>,
    pub active_note_id: Option<String>,
    /// 旧版单一路线图字段：仅用于读取旧存档并交给前端迁移，新存档不再写入。
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub roadmap: Vec<Milestone>,
    pub roadmap_projects: Vec<RoadmapProject>,
    pub active_project_id: Option<String>,
    pub graph: GraphData,
}

impl Default for WorkspaceContent {
    fn default() -> Self {
        Self {
            version: 1,
            notes: Vec::new(),
            active_note_id: None,
            roadmap: Vec::new(),
            roadmap_projects: Vec::new(),
            active_project_id: None,
            graph: GraphData::default(),
        }
    }
}

impl WorkspaceContent {
    pub fn from_state(state: &AppState) -> Self {
        Self {
            version: 1,
            notes: state.notes.clone(),
            active_note_id: state.active_note_id.clone(),
            roadmap: state.roadmap.clone(),
            roadmap_projects: state.roadmap_projects.clone(),
            active_project_id: state.active_project_id.clone(),
            graph: state.graph.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppState {
    pub version: u32,
    pub notes: Vec<Note>,
    pub active_note_id: Option<String>,
    /// 旧版单一路线图字段：仅用于读取旧存档并交给前端迁移，新存档不再写入。
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub roadmap: Vec<Milestone>,
    pub roadmap_projects: Vec<RoadmapProject>,
    pub active_project_id: Option<String>,
    pub graph: GraphData,
    pub settings: Settings,
    /// 全部工作区元数据（保存在应用数据根目录的 leafnote.json 中）。
    pub workspaces: Vec<WorkspaceMeta>,
    pub active_workspace_id: String,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            version: 2,
            notes: Vec::new(),
            active_note_id: None,
            roadmap: Vec::new(),
            roadmap_projects: Vec::new(),
            active_project_id: None,
            graph: GraphData::default(),
            settings: Settings::default(),
            workspaces: Vec::new(),
            active_workspace_id: String::new(),
        }
    }
}

impl AppState {
    fn from_parts(
        content: WorkspaceContent,
        settings: Settings,
        workspaces: Vec<WorkspaceMeta>,
        active_workspace_id: String,
    ) -> Self {
        Self {
            version: 2,
            notes: content.notes,
            active_note_id: content.active_note_id,
            roadmap: content.roadmap,
            roadmap_projects: content.roadmap_projects,
            active_project_id: content.active_project_id,
            graph: content.graph,
            settings,
            workspaces,
            active_workspace_id,
        }
    }
}

/// 应用数据根目录 leafnote.json 的新格式：全局设置 + 工作区索引（工作区内容在各文件夹内）。
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct GlobalState {
    version: u32,
    settings: Settings,
    active_workspace_id: String,
    workspaces: Vec<WorkspaceMeta>,
}

fn resolve_active_workspace_id(workspaces: &[WorkspaceMeta], requested: &str) -> String {
    if workspaces.iter().any(|item| item.id == requested) {
        requested.to_string()
    } else {
        workspaces
            .first()
            .map(|item| item.id.clone())
            .unwrap_or_default()
    }
}

fn data_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("无法定位应用数据目录：{err}"))?;
    Ok(dir.join("leafnote.json"))
}

fn read_global_state(app: &AppHandle) -> Result<Option<GlobalState>, String> {
    let path = data_file(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).map_err(|err| format!("读取存档失败：{err}"))?;
    if raw.trim().is_empty() {
        return Ok(None);
    }
    let value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|err| format!("解析存档失败：{err}"))?;
    if value.get("workspaces").is_none() || value.get("notes").is_some() {
        return Ok(None);
    }
    let global = serde_json::from_value::<GlobalState>(value)
        .map_err(|err| format!("解析存档失败：{err}"))?;
    Ok(Some(global))
}

fn write_global_state(app: &AppHandle, global: &GlobalState) -> Result<(), String> {
    let path = data_file(app)?;
    workspaces::write_json_atomic(&path, global)
}

/// 读取应用状态：
/// - 新格式：根目录 leafnote.json 保存全局设置与工作区索引，当前工作区内容从
///   「文档\Leafnote Workspaces\<工作区>\leafnote.json」读取；
/// - 旧格式：把旧 leafnote.json 中的内容迁移到文档目录下的第一个工作区文件夹，再改写根目录索引；
/// - 无存档：返回 None，由前端创建默认工作区与示例内容。
fn read_app_state(app: &AppHandle) -> Result<Option<AppState>, String> {
    let path = data_file(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).map_err(|err| format!("读取存档失败：{err}"))?;
    if raw.trim().is_empty() {
        return Ok(None);
    }
    let value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|err| format!("解析存档失败：{err}"))?;
    let is_registry = value.get("workspaces").is_some() && value.get("notes").is_none();
    if is_registry {
        let global = serde_json::from_value::<GlobalState>(value)
            .map_err(|err| format!("解析存档失败：{err}"))?;
        if global.workspaces.is_empty() {
            return Ok(Some(AppState {
                version: 2,
                settings: global.settings,
                ..Default::default()
            }));
        }
        let active_id = resolve_active_workspace_id(&global.workspaces, &global.active_workspace_id);
        let active_meta = global
            .workspaces
            .iter()
            .find(|item| item.id == active_id)
            .ok_or_else(|| "无法定位当前工作区".to_string())?;
        let content = workspaces::read_workspace_content(app, &active_meta.folder)?.unwrap_or_default();
        return Ok(Some(AppState::from_parts(
            content,
            global.settings,
            global.workspaces,
            active_id,
        )));
    }

    // 旧版单文件存档：迁移到文档目录下的工作区文件夹。
    let mut legacy: AppState =
        serde_json::from_value(value).map_err(|err| format!("解析存档失败：{err}"))?;
    if !legacy.workspaces.is_empty() {
        legacy.active_workspace_id =
            resolve_active_workspace_id(&legacy.workspaces, &legacy.active_workspace_id);
        return Ok(Some(legacy));
    }
    let content = WorkspaceContent::from_state(&legacy);
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let meta = workspaces::create_workspace_folder(
        app,
        &format!("ws-{stamp}"),
        "我的工作区",
        "other",
        "从旧版存档迁移的工作区",
        &content,
    )?;
    legacy.workspaces = vec![meta.clone()];
    legacy.active_workspace_id = meta.id.clone();
    legacy.version = 2;
    let global = GlobalState {
        version: 2,
        settings: legacy.settings.clone(),
        active_workspace_id: legacy.active_workspace_id.clone(),
        workspaces: legacy.workspaces.clone(),
    };
    write_global_state(app, &global)?;
    Ok(Some(legacy))
}

#[tauri::command]
fn load_state(app: AppHandle) -> Result<Option<AppState>, String> {
    read_app_state(&app)
}

#[tauri::command]
fn save_state(app: AppHandle, state: AppState) -> Result<(), String> {
    if state.workspaces.is_empty() {
        return Err("没有可用的工作区".to_string());
    }
    let active_id = resolve_active_workspace_id(&state.workspaces, &state.active_workspace_id);
    let active_meta = state
        .workspaces
        .iter()
        .find(|item| item.id == active_id)
        .ok_or_else(|| "无法定位当前工作区".to_string())?;
    let content = WorkspaceContent::from_state(&state);
    workspaces::write_workspace_content(&app, &active_meta.folder, &content)?;
    workspaces::write_workspace_meta(&app, active_meta)?;
    let global = GlobalState {
        version: 2,
        settings: state.settings.clone(),
        active_workspace_id: active_id,
        workspaces: state.workspaces.clone(),
    };
    write_global_state(&app, &global)
}

#[tauri::command]
fn export_backup(app: AppHandle, state: AppState) -> Result<String, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let file_name = format!("leafnote-backup-{stamp}.json");
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|err| format!("无法定位导出目录：{err}"))?;
    fs::create_dir_all(&dir).map_err(|err| format!("无法创建导出目录：{err}"))?;
    let path = dir.join(file_name);

    let active_id = resolve_active_workspace_id(&state.workspaces, &state.active_workspace_id);
    let mut workspace_values = Vec::new();
    for meta in &state.workspaces {
        let content = if meta.id == active_id {
            WorkspaceContent::from_state(&state)
        } else {
            workspaces::read_workspace_content(&app, &meta.folder)?.unwrap_or_default()
        };
        let content_value = serde_json::to_value(&content)
            .map_err(|err| format!("序列化工作区内容失败：{err}"))?;
        workspace_values.push(serde_json::json!({
            "id": meta.id,
            "folder": meta.folder,
            "title": meta.title,
            "type": meta.workspace_type,
            "description": meta.description,
            "createdAt": meta.created_at,
            "updatedAt": meta.updated_at,
            "content": content_value,
        }));
    }
    let exported_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let backup = serde_json::json!({
        "format": "leafnote-backup",
        "version": 2,
        "exportedAt": exported_at,
        "settings": state.settings,
        "activeWorkspaceId": active_id,
        "workspaces": workspace_values,
    });
    let json = serde_json::to_string_pretty(&backup)
        .map_err(|err| format!("序列化备份失败：{err}"))?;
    fs::write(&path, json.as_bytes()).map_err(|err| format!("写入备份失败：{err}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// 汇总全部工作区（元数据 + 当前内容）作为云端同步载荷。
#[tauri::command]
fn collect_sync_payload(app: AppHandle, state: AppState) -> Result<webdav::SyncPayload, String> {
    let active_id = resolve_active_workspace_id(&state.workspaces, &state.active_workspace_id);
    let mut items = Vec::new();
    for meta in &state.workspaces {
        let content = if meta.id == active_id {
            WorkspaceContent::from_state(&state)
        } else {
            workspaces::read_workspace_content(&app, &meta.folder)?.unwrap_or_default()
        };
        items.push(webdav::SyncWorkspace {
            id: meta.id.clone(),
            title: meta.title.clone(),
            workspace_type: meta.workspace_type.clone(),
            description: meta.description.clone(),
            created_at: meta.created_at.clone(),
            updated_at: meta.updated_at.clone(),
            notes: content.notes,
            active_note_id: content.active_note_id,
            roadmap_projects: content.roadmap_projects,
            active_project_id: content.active_project_id,
            graph: content.graph,
        });
    }
    let active = if state.workspaces.iter().any(|item| item.id == active_id) {
        Some(active_id)
    } else {
        state.workspaces.first().map(|item| item.id.clone())
    };
    Ok(webdav::SyncPayload {
        active_workspace_id: active,
        workspaces: items,
        ..Default::default()
    })
}

/// 应用云端同步载荷：用云端全部工作区覆盖本机工作区文件夹（保留本机全局设置）。
#[tauri::command]
fn apply_sync_payload(app: AppHandle, payload: webdav::SyncPayload) -> Result<AppState, String> {
    let mut payload = payload;
    payload.normalize_legacy();
    if payload.workspaces.is_empty() {
        return Err("云端同步数据不包含任何工作区".to_string());
    }
    let global = read_global_state(&app)?;
    let settings = global
        .as_ref()
        .map(|item| item.settings.clone())
        .unwrap_or_default();
    let old_metas = global
        .as_ref()
        .map(|item| item.workspaces.clone())
        .unwrap_or_default();

    let mut incoming: Vec<webdav::SyncWorkspace> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    for mut item in payload.workspaces.into_iter() {
        if item.id.trim().is_empty() {
            item.id = format!("workspace-{}", incoming.len() + 1);
        }
        if !seen_ids.insert(item.id.clone()) {
            continue;
        }
        incoming.push(item);
    }
    if incoming.is_empty() {
        return Err("云端同步数据不包含任何工作区".to_string());
    }

    let root = workspaces::workspaces_root(&app)?;
    fs::create_dir_all(&root).map_err(|err| format!("无法创建工作区根目录：{err}"))?;
    let incoming_ids: HashSet<String> = incoming.iter().map(|item| item.id.clone()).collect();
    let keep_folders: HashSet<String> = old_metas
        .iter()
        .filter(|item| incoming_ids.contains(&item.id))
        .map(|item| item.folder.to_lowercase())
        .collect();
    // 删除云端已不存在的本机工作区文件夹（仅限工作区索引中登记过的安全文件夹）。
    for old in &old_metas {
        if incoming_ids.contains(&old.id) {
            continue;
        }
        if keep_folders.contains(&old.folder.to_lowercase()) {
            continue;
        }
        if workspaces::is_safe_folder_name(&old.folder) {
            let dir = root.join(&old.folder);
            if dir.exists() {
                let _ = fs::remove_dir_all(&dir);
            }
        }
    }

    let mut occupied: HashSet<String> = HashSet::new();
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                occupied.insert(name.to_lowercase());
            }
        }
    }
    let mut used: HashSet<String> = HashSet::new();
    let mut new_metas: Vec<WorkspaceMeta> = Vec::new();
    let mut contents: Vec<WorkspaceContent> = Vec::new();
    for item in &incoming {
        let title = workspaces::normalize_title(&item.title);
        let workspace_type = workspaces::normalize_type(&item.workspace_type);
        let description = item.description.trim().to_string();
        let mut reused: Option<String> = None;
        if let Some(old) = old_metas.iter().find(|old| old.id == item.id) {
            if workspaces::is_safe_folder_name(&old.folder)
                && !used.contains(&old.folder.to_lowercase())
            {
                reused = Some(old.folder.clone());
            }
        }
        let folder = match reused {
            Some(folder) => folder,
            None => {
                let base = workspaces::sanitize_folder_name(&title);
                let mut candidate = base.clone();
                let mut index = 2;
                while used.contains(&candidate.to_lowercase())
                    || occupied.contains(&candidate.to_lowercase())
                {
                    candidate = format!("{base} ({index})");
                    index += 1;
                }
                candidate
            }
        };
        used.insert(folder.to_lowercase());
        let now = workspaces::now_iso();
        let created_at = if item.created_at.trim().is_empty() {
            now.clone()
        } else {
            item.created_at.clone()
        };
        let updated_at = if item.updated_at.trim().is_empty() {
            created_at.clone()
        } else {
            item.updated_at.clone()
        };
        let meta = WorkspaceMeta {
            id: item.id.clone(),
            folder,
            title,
            workspace_type,
            description,
            created_at,
            updated_at,
        };
        let content = WorkspaceContent {
            version: 1,
            notes: item.notes.clone(),
            active_note_id: item.active_note_id.clone(),
            roadmap: Vec::new(),
            roadmap_projects: item.roadmap_projects.clone(),
            active_project_id: item.active_project_id.clone(),
            graph: item.graph.clone(),
        };
        workspaces::write_workspace_content(&app, &meta.folder, &content)?;
        workspaces::write_workspace_meta(&app, &meta)?;
        new_metas.push(meta);
        contents.push(content);
    }

    let active_id = match payload.active_workspace_id.as_deref() {
        Some(id) if new_metas.iter().any(|item| item.id == id) => id.to_string(),
        _ => new_metas[0].id.clone(),
    };
    let global_next = GlobalState {
        version: 2,
        settings: settings.clone(),
        active_workspace_id: active_id.clone(),
        workspaces: new_metas.clone(),
    };
    write_global_state(&app, &global_next)?;
    let active_index = new_metas
        .iter()
        .position(|item| item.id == active_id)
        .unwrap_or(0);
    let active_content = contents[active_index].clone();
    Ok(AppState::from_parts(active_content, settings, new_metas, active_id))
}

fn sanitize_filename(input: &str) -> String {
    let cleaned: String = input
        .trim()
        .chars()
        .map(|ch| match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            ch if ch.is_control() => ' ',
            ch => ch,
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_matches(|ch| ch == '.' || ch == ' ');
    trimmed.chars().take(36).collect::<String>().trim().to_string()
}

/// 将单篇手记导出为 Markdown 文件（保存到系统「下载」文件夹）。
#[tauri::command]
fn export_note(app: AppHandle, title: String, content: String) -> Result<String, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let safe_title = sanitize_filename(&title);
    let base = if safe_title.is_empty() {
        "未命名笔记".to_string()
    } else {
        safe_title
    };
    let file_name = format!("leafnote-{base}-{stamp}.md");
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|err| format!("无法定位导出目录：{err}"))?;
    fs::create_dir_all(&dir).map_err(|err| format!("无法创建导出目录：{err}"))?;
    let path = dir.join(file_name);

    let display_title = title.trim();
    let body = content.trim_end();
    let mut markdown = String::new();
    if !display_title.is_empty() {
        markdown.push_str("# ");
        markdown.push_str(display_title);
        markdown.push('\n');
        if !body.is_empty() {
            markdown.push('\n');
        }
    }
    markdown.push_str(body);
    if !markdown.ends_with('\n') {
        markdown.push('\n');
    }

    fs::write(&path, markdown.as_bytes()).map_err(|err| format!("写入笔记失败：{err}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// 将 Leafnote 写入 / 移除当前用户的 Windows 开机启动项（HKCU Run 键）。
#[cfg(target_os = "windows")]
fn apply_auto_start(enabled: bool) -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (run_key, _) = hkcu
        .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
        .map_err(|err| format!("无法打开开机启动注册表项：{err}"))?;

    if enabled {
        let exe = std::env::current_exe().map_err(|err| format!("无法定位程序路径：{err}"))?;
        let exe_text = exe.to_string_lossy();
        let clean = exe_text.strip_prefix(r"\\?\").unwrap_or(&exe_text);
        let command = format!("\"{clean}\"");
        run_key
            .set_value("Leafnote", &command)
            .map_err(|err| format!("写入开机启动注册表失败：{err}"))?;
    } else {
        match run_key.delete_value("Leafnote") {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(format!("移除开机启动注册表失败：{err}")),
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn apply_auto_start(_enabled: bool) -> Result<(), String> {
    Err("开机启动目前仅支持 Windows".to_string())
}

#[tauri::command]
fn set_auto_start(enabled: bool) -> Result<(), String> {
    apply_auto_start(enabled)
}

/// 隐藏主窗口到系统托盘，应用继续在后台常驻运行。
#[tauri::command]
fn hide_to_tray(window: WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|err| err.to_string())
}

/// 彻底退出应用（前端已完成存档刷新后调用），同时移除托盘图标。
#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn window_minimize(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|err| err.to_string())
}

#[tauri::command]
fn window_show(window: WebviewWindow) -> Result<(), String> {
    window.show().map_err(|err| err.to_string())?;
    window.set_focus().map_err(|err| err.to_string())?;
    Ok(())
}

#[tauri::command]
fn set_always_on_top(window: WebviewWindow, pinned: bool) -> Result<(), String> {
    window.set_always_on_top(pinned).map_err(|err| err.to_string())
}

/// 更新全局快捷键：先尝试注册新快捷键，失败时回滚到原快捷键。
/// 使用 async 命令让注册动作在主线程之外执行，避免阻塞事件循环。
#[tauri::command]
async fn set_shortcut(app: AppHandle, shortcut: String) -> Result<(), String> {
    let normalized = shortcut.trim().to_string();
    let parsed = Shortcut::from_str(&normalized).map_err(|_| "快捷键格式无效".to_string())?;

    let registry = app.state::<ShortcutRegistry>();
    let mut current = registry
        .current
        .lock()
        .map_err(|_| "快捷键状态暂不可用".to_string())?;

    if current.as_deref() == Some(normalized.as_str()) {
        return Ok(());
    }

    let previous = current.clone();
    let previous_shortcut = previous
        .as_deref()
        .and_then(|value| Shortcut::from_str(value).ok());

    let global = app.global_shortcut();
    if let Some(prev) = previous_shortcut {
        let _ = global.unregister(prev);
    }

    match global.register(parsed) {
        Ok(()) => {
            *current = Some(normalized);
            Ok(())
        }
        Err(err) => {
            eprintln!("[Leafnote] 注册快捷键 {normalized} 失败: {err}");
            // 新快捷键被系统或其他程序拒绝时，尽量恢复原绑定。
            if let Some(prev) = previous.as_deref().and_then(|value| Shortcut::from_str(value).ok()) {
                let _ = global.register(prev);
            }
            Err("该快捷键可能已被其他程序占用，请换一个组合键".to_string())
        }
    }
}

#[tauri::command]
fn shortcut_status(app: AppHandle) -> Option<String> {
    app.state::<ShortcutRegistry>()
        .current
        .lock()
        .ok()
        .and_then(|current| current.clone())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // 已存在实例时拦截第二个进程，并直接显示、聚焦第一个实例的窗口。
            reveal_main_window(app);
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        if let Some(window) = app.get_webview_window("main") {
                            toggle_main_window(app, &window);
                        }
                    }
                })
                .build(),
        )
        .manage(ShortcutRegistry::default())
        .setup(|app| {
            let handle = app.handle();
            if let Ok(Some(state)) = read_app_state(handle) {
                if state.settings.always_on_top {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.set_always_on_top(true);
                    }
                }
                #[cfg(target_os = "windows")]
                {
                    // 每次启动按存档同步开机启动项：开启时刷新当前 exe 路径，关闭时清理残留项。
                    if let Err(err) = apply_auto_start(state.settings.auto_start) {
                        eprintln!("[Leafnote] 同步开机启动项失败: {err}");
                    }
                }
            }
            setup_tray(handle)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            workspaces::load_workspace,
            workspaces::create_workspace,
            workspaces::update_workspace,
            workspaces::delete_workspace,
            collect_sync_payload,
            apply_sync_payload,
            export_backup,
            export_note,
            hide_to_tray,
            quit_app,
            set_auto_start,
            window_minimize,
            window_show,
            set_always_on_top,
            set_shortcut,
            shortcut_status,
            webdav::webdav_get_config,
            webdav::webdav_save_config,
            webdav::webdav_clear_config,
            webdav::webdav_test,
            webdav::webdav_sync
        ])
        .run(tauri::generate_context!())
        .expect("启动 Leafnote 失败");
}
