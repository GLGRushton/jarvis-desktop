//! A tap on a plugin screen (card D-8): what the window may send to `POST /ui/v1/act`, and the
//! pictures it may show. The window hands over the core's signed reference, an idempotency key
//! and at most one typed value (the core's card W-07); this checks that shape and nothing else,
//! so the reference reaches the core exactly as the core signed it.

use serde_json::{Map, Value};

use crate::client::Picture;

/// The longest reference accepted; the core refuses a tap over 8 KiB in all.
pub const MAX_REF_LEN: usize = 7 * 1024;
/// The most items in a typed value that is a list.
pub const MAX_VALUE_ITEMS: usize = 64;
/// The longest typed string (a composer's text).
pub const MAX_VALUE_TEXT: usize = 2 * 1024;

/// The body to post for `tap`, or `None` when it is not a tap: an object with a non-empty `ref`
/// of the core's characters, a `key` of 8 to 64 of `[A-Za-z0-9_-]`, and at most a `value` that
/// is a string, number, boolean, null or a short list of those. Any other field is refused.
pub fn tap_body(tap: &Value) -> Option<Value> {
    let o = tap.as_object()?;
    if o.keys()
        .any(|k| !matches!(k.as_str(), "ref" | "key" | "value"))
    {
        return None;
    }
    let r = o.get("ref")?.as_str()?;
    let ref_ok = !r.is_empty()
        && r.len() <= MAX_REF_LEN
        && r.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b'~'));
    let key = o.get("key")?.as_str()?;
    let key_ok = (8..=64).contains(&key.len())
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    let value_ok = o.get("value").is_none_or(|v| match v {
        Value::Array(items) => items.len() <= MAX_VALUE_ITEMS && items.iter().all(scalar),
        other => scalar(other),
    });
    (ref_ok && key_ok && value_ok).then(|| Value::Object(Map::clone(o)))
}

fn scalar(v: &Value) -> bool {
    match v {
        Value::String(s) => s.len() <= MAX_VALUE_TEXT,
        Value::Null | Value::Bool(_) | Value::Number(_) => true,
        Value::Array(_) | Value::Object(_) => false,
    }
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Standard base64 with padding.
pub fn base64(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            chunk.get(1).copied().unwrap_or(0),
            chunk.get(2).copied().unwrap_or(0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                let at = usize::try_from((n >> (18 - 6 * i)) & 63).unwrap_or(0);
                out.push(char::from(B64[at]));
            } else {
                out.push('=');
            }
        }
    }
    out
}

impl Picture {
    /// A `data:` URL the window can show under its content security policy (`img-src data:`).
    pub fn data_url(&self) -> String {
        format!("data:{};base64,{}", self.content_type, base64(&self.bytes))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_tap_goes_out_exactly_as_it_came() {
        for tap in [
            json!({"ref": "v1.test-payload.test-signature", "key": "test-key-0001"}),
            json!({"ref": "v1.a_b-c.d", "key": "abcdefgh", "value": true}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "value": null}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "value": "Oat milk"}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "value": 35}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "value": ["a", 1, false, null]}),
        ] {
            assert_eq!(tap_body(&tap), Some(tap.clone()), "{tap}");
        }
    }

    #[test]
    fn anything_else_is_not_a_tap() {
        let long_ref = "a".repeat(MAX_REF_LEN + 1);
        let long_text = "a".repeat(MAX_VALUE_TEXT + 1);
        for bad in [
            json!(null),
            json!("v1.a.b"),
            json!({"key": "abcdefgh"}),
            json!({"ref": "", "key": "abcdefgh"}),
            json!({"ref": "v1.a.b"}),
            json!({"ref": "v1.a.b", "key": "short"}),
            json!({"ref": "v1.a.b", "key": "has space in it"}),
            json!({"ref": "v1.a b", "key": "abcdefgh"}),
            json!({"ref": "v1/../b", "key": "abcdefgh"}),
            json!({"ref": long_ref, "key": "abcdefgh"}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "value": {"x": 1}}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "value": [[1]]}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "value": long_text}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "call": "delete_everything"}),
            json!({"ref": "v1.a.b", "key": "abcdefgh", "args": {"room": "x"}}),
        ] {
            assert_eq!(tap_body(&bad), None, "{bad}");
        }
    }

    #[test]
    fn base64_matches_the_standard() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64(&[0xff, 0xfe, 0xfd, 0x00]), "//79AA==");
        let p = Picture {
            content_type: "image/png",
            bytes: b"PNG".to_vec(),
        };
        assert_eq!(p.data_url(), "data:image/png;base64,UE5H");
    }
}
