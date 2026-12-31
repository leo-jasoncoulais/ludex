//! Owned libraries from external stores (Steam and Epic Games).
//!
//! Unlike the desktop launcher import, which reads what is *installed* on one
//! machine, this lists everything the account *owns*.
//!
//! * Steam uses the official Web API (`IPlayerService/GetOwnedGames`). The API
//!   key comes from the request or `LUDEX_STEAM_API_KEY` and is never stored.
//! * Epic has no public library API, so the user uploads the JSON that
//!   Legendary (`legendary list --json`) or Heroic (`legendary_library.json`)
//!   already produce. Ludex never sees an Epic password or token.

use axum::extract::{DefaultBodyLimit, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;

use crate::api_keys::Scope;
use crate::auth::AuthUser;
use crate::db;
use crate::error::ApiError;
use crate::extract::{ApiPath, JsonBody};
use crate::owned_stores::{fetch_steam, parse_epic};
use crate::state::AppState;

pub(crate) const STEAM: &str = "steam";
pub(crate) const EPIC: &str = "epic";
const STEAM_API: &str = "https://api.steampowered.com";
/// A `legendary list --json` dump carries full metadata and can be large.
const MAX_EPIC_BYTES: usize = 32 * 1024 * 1024;
const DELETE_SOURCE: [&str; 2] = [
    "DELETE FROM owned_games WHERE user_id = ? AND source = ?",
    "DELETE FROM owned_accounts WHERE user_id = ? AND source = ?",
];

use crate::openapi::{body, ok, route, Auth, Payload, RouteDoc};
use utoipa::openapi::path::HttpMethod;

/// OpenAPI entries for [`router`].
pub(crate) const DOCS: &[RouteDoc] = &[
    route(
        HttpMethod::Get,
        "/owned-library",
        "Library",
        "Games owned on Steam and Epic",
        Auth::Session,
        Payload::Schema("OwnedLibrary"),
    ),
    ok(
        body(
            route(
                HttpMethod::Post,
                "/owned-library/steam/sync",
                "Library",
                "Sync the owned Steam library through the Steam Web API",
                Auth::Session,
                Payload::Schema("OwnedLibrary"),
            ),
            "SteamSyncRequest",
        ),
        200,
    ),
    ok(
        body(
            route(
                HttpMethod::Post,
                "/owned-library/epic/import",
                "Library",
                "Import a Legendary or Heroic Epic library file",
                Auth::Session,
                Payload::Schema("OwnedLibrary"),
            ),
            "EpicImportRequest",
        ),
        200,
    ),
    ok(
        route(
            HttpMethod::Delete,
            "/owned-library/{source}",
            "Library",
            "Remove a synced store and its games",
            Auth::Session,
            Payload::None,
        ),
        204,
    ),
];

/// Owned-library routes.
pub fn router() -> Router<AppState> {
    Router::new()
        .route("/owned-library", get(list))
        .route("/owned-library/steam/sync", post(sync_steam))
        .route(
            "/owned-library/epic/import",
            post(import_epic).layer(DefaultBodyLimit::max(MAX_EPIC_BYTES)),
        )
        .route("/owned-library/{source}", delete(unlink))
}

/// One owned game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct OwnedGame {
    /// `steam` or `epic`.
    pub source: String,
    /// Steam app id or Epic app name.
    pub external_id: String,
    /// Store title.
    pub title: String,
    /// Playtime reported by the store (Steam only, otherwise 0).
    pub playtime_minutes: i64,
}

/// One synced store.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct OwnedAccount {
    /// `steam` or `epic`.
    pub source: String,
    /// SteamID64; absent for Epic.
    pub account_id: Option<String>,
    /// Last successful sync, RFC 3339.
    pub synced_at: String,
}

/// `GET /api/owned-library`.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct OwnedLibrary {
    /// Stores this user has synced.
    pub accounts: Vec<OwnedAccount>,
    /// Owned games, ordered by title.
    pub games: Vec<OwnedGame>,
    /// Whether the server provides a Steam Web API key.
    pub steam_key_configured: bool,
}

/// `POST /api/owned-library/steam/sync`.
#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SteamSyncRequest {
    /// SteamID64, profile URL or custom profile name.
    pub steam_id: String,
    /// Optional personal Web API key; used once, never stored.
    #[serde(default)]
    pub api_key: Option<String>,
}

/// `POST /api/owned-library/epic/import`.
#[derive(Debug, Deserialize, ToSchema)]
pub struct EpicImportRequest {
    /// Parsed Legendary or Heroic library JSON.
    pub library: Value,
}

fn server_key() -> Option<String> {
    std::env::var("LUDEX_STEAM_API_KEY")
        .ok()
        .map(|key| key.trim().to_string())
        .filter(|key| !key.is_empty())
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<OwnedLibrary>, ApiError> {
    user.require_scope(Scope::Read)?;
    load(&state, user.id).await.map(Json)
}

async fn load(state: &AppState, user_id: i64) -> Result<OwnedLibrary, ApiError> {
    let accounts = db::query(
        "SELECT source, account_id, synced_at FROM owned_accounts WHERE user_id = ? \
         ORDER BY source",
    )
    .bind(user_id)
    .fetch_all(&state.core.pool)
    .await
    .map_err(ApiError::from)?
    .iter()
    .map(|row| OwnedAccount {
        source: row.get("source"),
        account_id: row.get("account_id"),
        synced_at: row.get("synced_at"),
    })
    .collect();
    let games = db::query(
        "SELECT source, external_id, title, playtime_minutes FROM owned_games \
         WHERE user_id = ? ORDER BY LOWER(title), source",
    )
    .bind(user_id)
    .fetch_all(&state.core.pool)
    .await
    .map_err(ApiError::from)?
    .iter()
    .map(|row| OwnedGame {
        source: row.get("source"),
        external_id: row.get("external_id"),
        title: row.get("title"),
        playtime_minutes: row.get("playtime_minutes"),
    })
    .collect();
    Ok(OwnedLibrary {
        accounts,
        games,
        steam_key_configured: server_key().is_some(),
    })
}

/// Replaces one store's rows atomically, so refunds and removals disappear.
async fn replace(
    state: &AppState,
    user_id: i64,
    source: &str,
    account_id: Option<&str>,
    games: &[OwnedGame],
) -> Result<(), ApiError> {
    let synced_at = db::db_time(db::now());
    state
        .core
        .pool
        .with_tx(async |tx| {
            for sql in DELETE_SOURCE {
                db::query(sql)
                    .bind(user_id)
                    .bind(source)
                    .execute(&mut *tx)
                    .await?;
            }
            db::query(
                "INSERT INTO owned_accounts (user_id, source, account_id, synced_at) \
                 VALUES (?, ?, ?, ?)",
            )
            .bind(user_id)
            .bind(source)
            .bind(account_id)
            .bind(&synced_at)
            .execute(&mut *tx)
            .await?;
            for game in games {
                db::query(
                    "INSERT INTO owned_games \
                     (user_id, source, external_id, title, playtime_minutes) \
                     VALUES (?, ?, ?, ?, ?)",
                )
                .bind(user_id)
                .bind(source)
                .bind(&game.external_id)
                .bind(&game.title)
                .bind(game.playtime_minutes)
                .execute(&mut *tx)
                .await?;
            }
            Ok::<_, ApiError>(())
        })
        .await
}

async fn sync_steam(
    State(state): State<AppState>,
    user: AuthUser,
    JsonBody(request): JsonBody<SteamSyncRequest>,
) -> Result<Json<OwnedLibrary>, ApiError> {
    user.require_scope(Scope::Write)?;
    let key = request
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .map(str::to_string)
        .or_else(server_key)
        .ok_or_else(|| {
            ApiError::bad_request("steam_key_missing", "A Steam Web API key is required")
        })?;
    let (steam_id, games) = fetch_steam(STEAM_API, &key, &request.steam_id).await?;
    replace(&state, user.id, STEAM, Some(&steam_id), &games).await?;
    load(&state, user.id).await.map(Json)
}

async fn import_epic(
    State(state): State<AppState>,
    user: AuthUser,
    JsonBody(request): JsonBody<EpicImportRequest>,
) -> Result<Json<OwnedLibrary>, ApiError> {
    user.require_scope(Scope::Write)?;
    let games = parse_epic(&request.library)?;
    replace(&state, user.id, EPIC, None, &games).await?;
    load(&state, user.id).await.map(Json)
}

async fn unlink(
    State(state): State<AppState>,
    user: AuthUser,
    ApiPath(source): ApiPath<String>,
) -> Result<StatusCode, ApiError> {
    user.require_scope(Scope::Write)?;
    if source != STEAM && source != EPIC {
        return Err(ApiError::not_found("unknown_source", "Unknown store"));
    }
    for sql in DELETE_SOURCE {
        db::query(sql)
            .bind(user.id)
            .bind(&source)
            .execute(&state.core.pool)
            .await
            .map_err(ApiError::from)?;
    }
    Ok(StatusCode::NO_CONTENT)
}
