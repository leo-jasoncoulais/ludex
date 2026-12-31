//! Owned-library import, isolation between accounts and removal.

mod common;

use common::TestServer;
use reqwest::StatusCode;
use serde_json::json;

#[tokio::test]
async fn epic_import_replaces_is_private_to_the_account_and_can_be_removed() {
    let server = TestServer::start().await;
    let (token, _) = server.setup().await;

    for name in ["Old", "Alpha"] {
        let (status, body) = server
            .post(
                "/api/owned-library/epic/import",
                Some(&token),
                Some(json!({"library": [{"app_name": name, "app_title": name}]})),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let (_, body) = server.get("/api/owned-library", Some(&token)).await;
    assert_eq!(body["games"].as_array().unwrap().len(), 1);
    assert_eq!(body["games"][0]["title"], "Alpha");
    assert_eq!(body["accounts"][0]["source"], "epic");

    // A wrong file leaves the previous import in place.
    let (status, _) = server
        .post(
            "/api/owned-library/epic/import",
            Some(&token),
            Some(json!({"library": {"nope": 1}})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    server
        .create_user(&token, "other", "password123", "user")
        .await;
    let (_, login) = server.login("other", "password123").await;
    let other = login["token"].as_str().expect("token");
    let (_, body) = server.get("/api/owned-library", Some(other)).await;
    assert!(body["games"].as_array().unwrap().is_empty());

    let (status, _) = server.delete("/api/owned-library/epic", &token).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, body) = server.get("/api/owned-library", Some(&token)).await;
    assert!(body["games"].as_array().unwrap().is_empty());
    assert!(body["accounts"].as_array().unwrap().is_empty());

    server.stop().await;
}

#[tokio::test]
async fn anonymous_requests_are_refused() {
    let server = TestServer::start().await;
    let (status, _) = server.get("/api/owned-library", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    server.stop().await;
}
