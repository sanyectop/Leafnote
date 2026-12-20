use crate::{WorkspaceContent, WorkspaceMeta};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

pub const WORKSPACES_DIR_NAME: &str = "Leafnote Workspaces";
pub const WORKSPACE_META_FILE: &str = "workspace.json";
pub const WORKSPACE_DATA_FILE: &str = "leafnote.json";

pub fn now_iso() -> String {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_string())
}

pub fn normalize_type(value: &str) -> String {
    match value.trim().to_lowercase().as_str() {
        "software" => "software",
        "article" => "article",
        "video" => "video",
        "game" => "game",
        "design" => "design",
        "study" => "study",
        "life" => "life",
        _ => "other",
    }
    .to_string()
}

pub fn normalize_title(title: &str) -> String {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        "未命名工作区".to_string()
    } else {
        trimmed.chars().take(60).collect::<String>().trim().to_string()
    }
}

/// 工作区根目录：系统「文档」目录下的 Leafnote Workspaces 文件夹。
pub fn workspaces_root(app: &AppHandle) -> Result<PathBuf, String> {
    let docs = app
        .path()
        .document_dir()
        .map_err(|err| format!("无法定位系统文档目录：{err}"))?;
    Ok(docs.join(WORKSPACES_DIR_NAME))
}

/// 仅允许单层、安全的文件夹名，防止通过元数据访问工作区根目录之外的位置。
pub fn is_safe_folder_name(name: &str) -> bool {
    if name.is_empty() || name == "." || name == ".." {
        return false;
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return false;
    }
    if name
        .chars()
        .any(|ch| matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || ch.is_control())
    {
        return false;
    }
    let mut components = Path::new(name).components();
    matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none()
}

pub fn sanitize_folder_name(title: &str) -> String {
    let replaced: String = title
        .trim()
        .chars()
        .map(|ch| match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            ch if ch.is_control() => ' ',
            // Windows 文件夹名末尾不能是点或空格，中间的点保持原样。
            ch => ch,
        })
        .collect();
    let collapsed = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_matches(|ch| ch == '.' || ch == ' ');
    let limited: String = trimmed.chars().take(40).collect::<String>().trim().to_string();
    if limited.is_empty() {
        "未命名工作区".to_string()
    } else {
        limited
    }
}

fn existing_folder_names(root: &Path) -> HashSet<String> {
    let mut names = HashSet::new();
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                names.insert(name.to_lowercase());
            }
        }
    }
    names
}

fn unique_folder_name(root: &Path, desired: &str, exclude: Option<&str>) -> String {
    let base = sanitize_folder_name(desired);
    let mut existing = existing_folder_names(root);
    if let Some(excluded) = exclude {
        existing.remove(&excluded.to_lowercase());
    }
    if !existing.contains(&base.to_lowercase()) {
        return base;
    }
    for index in 2..10_000 {
        let candidate = format!("{base} ({index})");
        if !existing.contains(&candidate.to_lowercase()) {
            return candidate;
        }
    }
    format!("{base} ({})", OffsetDateTime::now_utc().unix_timestamp())
}

pub fn workspace_dir(app: &AppHandle, folder: &str) -> Result<PathBuf, String> {
    if !is_safe_folder_name(folder) {
        return Err(format!("无效的工作区文件夹名：{folder}"));
    }
    Ok(workspaces_root(app)?.join(folder))
}

pub fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|err| format!("无法创建目录：{err}"))?;
    }
    let json = serde_json::to_string_pretty(value).map_err(|err| format!("序列化数据失败：{err}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json.as_bytes()).map_err(|err| format!("写入文件失败：{err}"))?;
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(path);
        fs::rename(&tmp, path).map_err(|err| format!("保存文件失败：{err}"))?;
    }
    Ok(())
}

pub fn read_workspace_content(app: &AppHandle, folder: &str) -> Result<Option<WorkspaceContent>, String> {
    let dir = workspace_dir(app, folder)?;
    let path = dir.join(WORKSPACE_DATA_FILE);
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).map_err(|err| format!("读取工作区存档失败：{err}"))?;
    if raw.trim().is_empty() {
        return Ok(None);
    }
    let content = serde_json::from_str::<WorkspaceContent>(&raw)
        .map_err(|err| format!("解析工作区存档失败：{err}"))?;
    Ok(Some(content))
}

pub fn write_workspace_content(
    app: &AppHandle,
    folder: &str,
    content: &WorkspaceContent,
) -> Result<(), String> {
    let dir = workspace_dir(app, folder)?;
    fs::create_dir_all(&dir).map_err(|err| format!("无法创建工作区文件夹：{err}"))?;
    write_json_atomic(&dir.join(WORKSPACE_DATA_FILE), content)
}

pub fn write_workspace_meta(app: &AppHandle, meta: &WorkspaceMeta) -> Result<(), String> {
    let dir = workspace_dir(app, &meta.folder)?;
    fs::create_dir_all(&dir).map_err(|err| format!("无法创建工作区文件夹：{err}"))?;
    write_json_atomic(&dir.join(WORKSPACE_META_FILE), meta)
}

fn read_workspace_meta_from_dir(dir: &Path) -> Option<WorkspaceMeta> {
    let raw = fs::read_to_string(dir.join(WORKSPACE_META_FILE)).ok()?;
    serde_json::from_str::<WorkspaceMeta>(&raw).ok()
}

/// 在文档目录的工作区根目录下创建一个工作区文件夹，并写入 metadata / 初始内容。
pub fn create_workspace_folder(
    app: &AppHandle,
    id: &str,
    title: &str,
    workspace_type: &str,
    description: &str,
    content: &WorkspaceContent,
) -> Result<WorkspaceMeta, String> {
    let root = workspaces_root(app)?;
    fs::create_dir_all(&root).map_err(|err| format!("无法创建工作区根目录：{err}"))?;
    let clean_title = normalize_title(title);
    let folder = unique_folder_name(&root, &clean_title, None);
    let dir = root.join(&folder);
    fs::create_dir_all(&dir).map_err(|err| format!("无法创建工作区文件夹：{err}"))?;
    let now = now_iso();
    let meta = WorkspaceMeta {
        id: id.to_string(),
        folder,
        title: clean_title,
        workspace_type: normalize_type(workspace_type),
        description: description.trim().to_string(),
        created_at: now.clone(),
        updated_at: now,
    };
    if let Err(err) = write_json_atomic(&dir.join(WORKSPACE_META_FILE), &meta) {
        let _ = fs::remove_dir_all(&dir);
        return Err(err);
    }
    if let Err(err) = write_json_atomic(&dir.join(WORKSPACE_DATA_FILE), content) {
        let _ = fs::remove_dir_all(&dir);
        return Err(err);
    }
    Ok(meta)
}

#[tauri::command]
pub fn create_workspace(
    app: AppHandle,
    id: String,
    title: String,
    workspace_type: String,
    description: String,
) -> Result<WorkspaceMeta, String> {
    let clean_id = id.trim();
    if clean_id.is_empty() {
        return Err("工作区标识不能为空".to_string());
    }
    create_workspace_folder(
        &app,
        clean_id,
        &title,
        &workspace_type,
        &description,
        &WorkspaceContent::default(),
    )
}

#[tauri::command]
pub fn update_workspace(
    app: AppHandle,
    id: String,
    title: String,
    workspace_type: String,
    description: String,
    folder: String,
) -> Result<WorkspaceMeta, String> {
    let root = workspaces_root(&app)?;
    let old_dir = workspace_dir(&app, &folder)?;
    let old_meta = read_workspace_meta_from_dir(&old_dir);
    let clean_title = normalize_title(&title);
    let desired = sanitize_folder_name(&clean_title);

    fs::create_dir_all(&root).map_err(|err| format!("无法创建工作区根目录：{err}"))?;
    let new_folder = if desired.eq_ignore_ascii_case(&folder) {
        folder.clone()
    } else {
        let candidate = unique_folder_name(&root, &clean_title, Some(&folder));
        let new_dir = root.join(&candidate);
        if old_dir.exists() {
            fs::rename(&old_dir, &new_dir)
                .map_err(|err| format!("重命名工作区文件夹失败（可能被其他程序占用）：{err}"))?;
        } else {
            fs::create_dir_all(&new_dir).map_err(|err| format!("无法创建工作区文件夹：{err}"))?;
        }
        candidate
    };

    let new_dir = root.join(&new_folder);
    if !new_dir.exists() {
        fs::create_dir_all(&new_dir).map_err(|err| format!("无法创建工作区文件夹：{err}"))?;
    }

    let now = now_iso();
    let created_at = old_meta
        .as_ref()
        .map(|meta| meta.created_at.clone())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| now.clone());
    let meta = WorkspaceMeta {
        id,
        folder: new_folder,
        title: clean_title,
        workspace_type: normalize_type(&workspace_type),
        description: description.trim().to_string(),
        created_at,
        updated_at: now,
    };
    write_json_atomic(&new_dir.join(WORKSPACE_META_FILE), &meta)?;
    Ok(meta)
}

#[tauri::command]
pub fn delete_workspace(app: AppHandle, folder: String) -> Result<(), String> {
    let dir = workspace_dir(&app, &folder)?;
    match fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("删除工作区文件夹失败：{err}")),
    }
}

#[tauri::command]
pub fn load_workspace(app: AppHandle, folder: String) -> Result<WorkspaceContent, String> {
    Ok(read_workspace_content(&app, &folder)?.unwrap_or_default())
}
