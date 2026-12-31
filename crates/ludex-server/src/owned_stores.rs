//! Readers for the libraries a user owns on Steam and Epic Games, used by
//! [`crate::routes::owned_library`].

use std::collections::BTreeMap;
use std::time::Duration;

use axum::http::StatusCode;
use serde_json::Value;

use crate::error::ApiError;
use crate::routes::owned_library::{OwnedGame, EPIC, STEAM};

/// Upper bound on the games kept for one store.
const MAX_GAMES: usize = 20_000;

/* ---------------------------------- Steam -------------------------------- */

#[derive(Debug, PartialEq, Eq)]
enum SteamRef {
    Id(String),
    Vanity(String),
}

/// Accepts a SteamID64, a `/profiles/<id>` or `/id/<name>` URL, or a name.
fn parse_steam_ref(input: &str) -> Option<SteamRef> {
    let trimmed = input.trim().trim_end_matches('/');
    let last = trimmed.rsplit('/').next()?;
    let valid = !last.is_empty()
        && last.len() <= 64
        && last
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !valid {
        return None;
    }
    let is_id =
        last.len() == 17 && last.starts_with("7656") && last.chars().all(|c| c.is_ascii_digit());
    Some(if is_id {
        SteamRef::Id(last.to_string())
    } else {
        SteamRef::Vanity(last.to_string())
    })
}

async fn steam_get(
    client: &reqwest::Client,
    url: String,
    query: &[(&str, &str)],
) -> Result<Value, ApiError> {
    let unreachable = || {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "steam_unreachable",
            "Steam did not answer; try again later",
        )
    };
    let response = client
        .get(url)
        .query(query)
        .send()
        .await
        // The URL holds the API key: it must never reach a log.
        .map_err(|error| {
            tracing::warn!(error = %error.without_url(), "Steam request failed");
            unreachable()
        })?;
    if matches!(response.status().as_u16(), 401 | 403) {
        return Err(ApiError::bad_request(
            "steam_key_rejected",
            "Steam rejected the Web API key",
        ));
    }
    if !response.status().is_success() {
        return Err(unreachable());
    }
    response.json().await.map_err(|_| unreachable())
}

pub(crate) async fn fetch_steam(
    base: &str,
    key: &str,
    input: &str,
) -> Result<(String, Vec<OwnedGame>), ApiError> {
    let reference = parse_steam_ref(input).ok_or_else(|| {
        ApiError::bad_request("invalid_steam_id", "Enter a SteamID64 or a profile URL")
    })?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ApiError::internal())?;
    let steam_id = match reference {
        SteamRef::Id(id) => id,
        SteamRef::Vanity(name) => {
            let body = steam_get(
                &client,
                format!("{base}/ISteamUser/ResolveVanityURL/v1/"),
                &[("key", key), ("vanityurl", &name)],
            )
            .await?;
            body["response"]["steamid"]
                .as_str()
                .ok_or_else(|| {
                    ApiError::bad_request("steam_profile_not_found", "Steam profile not found")
                })?
                .to_string()
        }
    };
    let body = steam_get(
        &client,
        format!("{base}/IPlayerService/GetOwnedGames/v1/"),
        &[
            ("key", key),
            ("steamid", &steam_id),
            ("include_appinfo", "1"),
            ("include_played_free_games", "1"),
        ],
    )
    .await?;
    Ok((steam_id, parse_steam_games(&body)?))
}

/// A private profile answers `{"response":{}}`; refusing it keeps the
/// previously synced list instead of wiping it.
fn parse_steam_games(body: &Value) -> Result<Vec<OwnedGame>, ApiError> {
    let response = &body["response"];
    let list = match response["games"].as_array() {
        Some(list) => list.as_slice(),
        None if response["game_count"].as_u64() == Some(0) => &[],
        None => return Err(ApiError::bad_request(
            "steam_library_private",
            "Steam hid this library: set “Game details” to public in the profile privacy settings",
        )),
    };
    let mut games = BTreeMap::new();
    for item in list.iter().take(MAX_GAMES) {
        let Some(app_id) = item["appid"].as_u64() else {
            continue;
        };
        let title = item["name"]
            .as_str()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map_or_else(|| format!("Steam app {app_id}"), str::to_string);
        games.insert(
            app_id,
            OwnedGame {
                source: STEAM.to_string(),
                external_id: app_id.to_string(),
                title,
                playtime_minutes: item["playtime_forever"].as_i64().unwrap_or(0).max(0),
            },
        );
    }
    Ok(games.into_values().collect())
}

/* ----------------------------------- Epic -------------------------------- */

/// Reads `legendary list --json` (an array) or Heroic's `legendary_library.json`
/// (`{"library": [...]}`). DLCs and Unreal Engine assets are skipped.
pub(crate) fn parse_epic(value: &Value) -> Result<Vec<OwnedGame>, ApiError> {
    let invalid = || {
        ApiError::bad_request(
            "invalid_epic_library",
            "Not a Legendary or Heroic Epic library file",
        )
    };
    let entries = value
        .as_array()
        .or_else(|| value["library"].as_array())
        .ok_or_else(invalid)?;
    let mut games = BTreeMap::new();
    for entry in entries {
        let text = |key: &str| {
            entry[key]
                .as_str()
                .map(str::trim)
                .filter(|v| !v.is_empty() && v.len() <= 512)
        };
        let (Some(app_name), Some(title)) = (
            text("app_name"),
            text("app_title").or_else(|| text("title")),
        ) else {
            continue;
        };
        let is_dlc = entry["metadata"].get("mainGameItem").is_some()
            || entry["install"]["is_dlc"].as_bool() == Some(true);
        let is_engine_asset = entry["metadata"]["namespace"].as_str() == Some("ue")
            || entry["namespace"].as_str() == Some("ue");
        if is_dlc || is_engine_asset {
            continue;
        }
        games.insert(
            app_name.to_string(),
            OwnedGame {
                source: EPIC.to_string(),
                external_id: app_name.to_string(),
                title: title.to_string(),
                playtime_minutes: 0,
            },
        );
        if games.len() >= MAX_GAMES {
            break;
        }
    }
    // An unrelated file must not erase a previous import.
    if games.is_empty() {
        return Err(invalid());
    }
    Ok(games.into_values().collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;
    use axum::{Json, Router};
    use serde_json::json;

    #[test]
    fn steam_references_accept_ids_urls_and_names() {
        let id = "76561197960287930";
        assert_eq!(parse_steam_ref(id), Some(SteamRef::Id(id.into())));
        assert_eq!(
            parse_steam_ref(&format!("https://steamcommunity.com/profiles/{id}/")),
            Some(SteamRef::Id(id.into()))
        );
        assert_eq!(
            parse_steam_ref("https://steamcommunity.com/id/gabe"),
            Some(SteamRef::Vanity("gabe".into()))
        );
        assert_eq!(parse_steam_ref("a b"), None);
        assert_eq!(parse_steam_ref(""), None);
    }

    #[test]
    fn a_private_steam_library_is_an_error_but_an_empty_one_is_not() {
        assert!(parse_steam_games(&json!({"response": {}})).is_err());
        assert!(parse_steam_games(&json!({"response": {"game_count": 0}}))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn epic_reads_both_formats_and_skips_dlc_and_engine_assets() {
        let legendary = json!([
            {"app_name": "a", "app_title": "Alpha", "metadata": {}},
            {"app_name": "d", "app_title": "DLC", "metadata": {"mainGameItem": {}}},
            {"app_name": "u", "app_title": "Asset", "metadata": {"namespace": "ue"}}
        ]);
        let games = parse_epic(&legendary).unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].title, "Alpha");

        let heroic = json!({"library": [{"app_name": "b", "title": "Beta"}]});
        assert_eq!(parse_epic(&heroic).unwrap()[0].external_id, "b");

        assert!(parse_epic(&json!({"library": []})).is_err());
        assert!(parse_epic(&json!({"nope": 1})).is_err());
    }

    /// Full HTTP round trip against a local stand-in for the Steam Web API.
    #[tokio::test]
    async fn steam_fetch_resolves_a_name_then_lists_games() {
        let app = Router::new()
            .route(
                "/ISteamUser/ResolveVanityURL/v1/",
                get(|| async { Json(json!({"response": {"steamid": "76561197960287930"}})) }),
            )
            .route(
                "/IPlayerService/GetOwnedGames/v1/",
                get(|| async {
                    Json(json!({"response": {"game_count": 1, "games": [
                        {"appid": 440, "name": "Team Fortress 2", "playtime_forever": 90}
                    ]}}))
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let (id, games) = fetch_steam(&base, "k", "gabe").await.unwrap();
        assert_eq!(id, "76561197960287930");
        assert_eq!(games[0].external_id, "440");
        assert_eq!(games[0].playtime_minutes, 90);
    }
}
