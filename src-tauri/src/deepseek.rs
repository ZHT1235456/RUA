use serde_json::Value;
use std::{io::Read, time::Duration};
use zeroize::Zeroizing;

pub type Reply<T> = Result<T, &'static str>;
pub const MODEL: &str = "deepseek-flash";
const BAD_CREDENTIAL: &str = "RUA.DeepSeek 凭据格式错误，请重新保存 API 密钥";
const NETWORK: &str = "无法连接 DeepSeek，请检查网络";
const RESPONSE: &str = "DeepSeek 响应格式异常";

fn authorization(blob: &[u8]) -> Reply<Zeroizing<String>> {
    // cmdkey writes UTF-16LE. Also accept plain ASCII from credential managers.
    let mut value = Zeroizing::new(String::with_capacity(blob.len() + 7));
    value.push_str("Bearer ");
    let wide = blob.get(1) == Some(&0);
    let width = if wide { 2 } else { 1 };
    let bytes = blob
        .strip_suffix(if wide { &[0, 0][..] } else { &[0][..] })
        .unwrap_or(blob);
    for ch in bytes.chunks(width) {
        if ch.len() != width || (wide && ch[1] != 0) || !ch[0].is_ascii_graphic() {
            return Err(BAD_CREDENTIAL);
        }
        value.push(char::from(ch[0]));
    }
    if !value.starts_with("Bearer sk-") || value.len() <= 10 {
        return Err(BAD_CREDENTIAL);
    }
    Ok(value)
}

#[cfg(windows)]
fn credential() -> Reply<Zeroizing<String>> {
    use windows_sys::{
        core::w,
        Win32::Security::Credentials::{CredFree, CredReadW, CRED_TYPE_GENERIC},
    };
    use zeroize::Zeroize;
    let mut ptr = std::ptr::null_mut();
    // CredReadW allocates one buffer. Only its returned copy is cleared, then
    // freed with CredFree. No reference to the credential escapes this scope.
    unsafe {
        if CredReadW(w!("RUA.DeepSeek"), CRED_TYPE_GENERIC, 0, &mut ptr) == 0 || ptr.is_null() {
            return Err("未找到 Windows 凭据 RUA.DeepSeek");
        }
        let data = (*ptr).CredentialBlob;
        let len = (*ptr).CredentialBlobSize as usize;
        let result = if data.is_null() || len == 0 {
            Err(BAD_CREDENTIAL)
        } else {
            let blob = std::slice::from_raw_parts_mut(data, len);
            let header = authorization(blob);
            blob.zeroize();
            header
        };
        CredFree(ptr.cast());
        result
    }
}

#[cfg(not(windows))]
fn credential() -> Reply<Zeroizing<String>> {
    Err("DeepSeek 密钥需要 Windows 凭据管理器")
}

pub fn exchange(body: Option<Value>) -> Reply<Value> {
    // No webview-supplied headers, destinations or redirects. Never propagate
    // transport errors or provider response text (they can contain secrets).
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(6))
        .timeout(Duration::from_secs(if body.is_some() { 60 } else { 20 }))
        .build();
    let auth = credential()?;
    let result = match body {
        None => agent
            .get("https://api.deepseek.com/models")
            .set("Authorization", &auth)
            .call(),
        Some(json) => agent
            .post("https://api.deepseek.com/chat/completions")
            .set("Authorization", &auth)
            .send_json(json),
    };
    drop(auth);
    let response = match result {
        Ok(r) if r.status() == 200 => r,
        Err(ureq::Error::Status(401 | 403, _)) => {
            return Err("DeepSeek 拒绝访问，请检查 RUA.DeepSeek 凭据和权限")
        }
        Err(ureq::Error::Status(402, _)) => return Err("DeepSeek 账户余额不足"),
        Err(ureq::Error::Status(429, _)) => return Err("DeepSeek 请求过于频繁，请稍后再试"),
        Err(ureq::Error::Status(400 | 422, _)) => return Err("DeepSeek 未接受本次请求"),
        Err(ureq::Error::Transport(_)) => return Err(NETWORK),
        _ => return Err("DeepSeek 服务暂不可用"),
    };
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(65537)
        .read_to_end(&mut bytes)
        .map_err(|_| NETWORK)?;
    if bytes.len() > 65536 {
        return Err(RESPONSE);
    }
    serde_json::from_slice(&bytes).map_err(|_| RESPONSE)
}

pub fn check() -> Reply<&'static str> {
    let result = exchange(None)?;
    let models = result["data"].as_array().ok_or(RESPONSE)?;
    if models.iter().any(|m| m["id"] == MODEL) {
        Ok(MODEL)
    } else {
        Err("鉴权成功，当前账户的模型列表中未找到 deepseek-flash")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "Only run explicitly with a local Windows credential. GET /models only."]
    fn live_models() -> Reply<()> {
        println!("Authenticated model: {}", check()?);
        Ok(())
    }

    #[test]
    fn checks_credential_encoding() {
        let wide: Vec<_> = "sk-test\0"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert!(authorization(&wide).is_ok_and(|a| *a == "Bearer sk-test"));
        assert!(authorization(b"sk-test").is_ok_and(|a| *a == "Bearer sk-test"));
        for data in [b"".as_slice(), b"sk-a\r\nX", b"sk-a\0b", b"invalid", b"sk-"] {
            assert!(authorization(data).is_err());
        }
    }
}
