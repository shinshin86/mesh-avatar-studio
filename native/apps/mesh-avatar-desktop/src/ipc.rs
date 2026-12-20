//! Local transports. All I/O (including audio decoding) stays off the UI thread.
use super::UserEvent;
use anyhow::{bail, ensure, Context, Result};
use mesh_avatar_media::Audio;
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpListener},
    path::PathBuf,
    sync::mpsc,
    thread,
    time::Duration,
};
use winit::event_loop::EventLoopProxy;
const LIMIT: usize = 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(10);
type Proxy = EventLoopProxy<UserEvent>;
pub struct Request {
    pub command: Value,
    pub audio: Option<Audio>,
    pub reply: mpsc::Sender<Value>,
}
#[derive(Default)]
pub struct Options {
    pub avatar: Option<PathBuf>,
    pub help: bool,
    stdin: bool,
    http: Option<SocketAddr>,
    token: Option<String>,
    socket: Option<PathBuf>,
}
pub fn parse(mut args: impl Iterator<Item = std::ffi::OsString>) -> Result<Options> {
    let mut o = Options::default();
    while let Some(arg) = args.next() {
        let mut next = || args.next().context("missing control option value");
        match arg.to_str() {
            Some("-h" | "--help") => o.help = true,
            Some("--control-stdin") => o.stdin = true,
            Some("--control-http") => {
                let addr: SocketAddr = next()?.to_str().context("invalid address")?.parse()?;
                ensure!(
                    matches!(addr.ip(),std::net::IpAddr::V4(v) if v==std::net::Ipv4Addr::LOCALHOST)
                        || addr.ip() == std::net::Ipv6Addr::LOCALHOST,
                    "loopback address required"
                );
                o.http = Some(addr)
            }
            Some("--control-token") => {
                let t = next()?
                    .into_string()
                    .map_err(|_| anyhow::anyhow!("invalid token"))?;
                ensure!(
                    !t.is_empty() && t.bytes().all(|b| b.is_ascii_graphic()),
                    "invalid token"
                );
                o.token = Some(t)
            }
            Some("--control-socket") => {
                ensure!(cfg!(unix), "socket requires Unix");
                o.socket = Some(next()?.into())
            }
            Some(s) if s.starts_with("--") => bail!("unknown flag {s}"),
            _ => {
                ensure!(o.avatar.is_none(), "expected at most one avatar path");
                o.avatar = Some(arg.into())
            }
        }
    }
    Ok(o)
}
fn error(e: anyhow::Error) -> Value {
    json!({"ok":false,"error":format!("{e:#}")})
}
fn dispatch(proxy: &Proxy, command: Value) -> Result<Value> {
    let audio = if command["op"] == "speakAudio" {
        Some(Audio::open(
            command["path"]
                .as_str()
                .context("expected audio path")?
                .as_ref(),
        )?)
    } else {
        None
    };
    let (reply, rx) = mpsc::channel();
    proxy
        .send_event(UserEvent::Control(Box::new(Request {
            command,
            audio,
            reply,
        })))
        .map_err(|_| anyhow::anyhow!("desktop stopped"))?;
    Ok(rx.recv_timeout(TIMEOUT)?)
}
fn lines(
    mut input: impl BufRead,
    mut out: impl Write,
    call: impl Fn(Value) -> Result<Value>,
) -> Result<()> {
    loop {
        let mut data = Vec::new();
        if input
            .by_ref()
            .take(LIMIT as u64 + 1)
            .read_until(b'\n', &mut data)?
            == 0
        {
            return Ok(());
        }
        ensure!(data.len() <= LIMIT, "command too long");
        let response = serde_json::from_slice(&data)
            .map_err(Into::into)
            .and_then(&call)
            .unwrap_or_else(error);
        writeln!(out, "{response}")?;
        out.flush()?;
    }
}
fn http(
    input: impl Read,
    token: &str,
    call: impl FnOnce(Value) -> Result<Value>,
) -> Result<(u16, Value)> {
    let mut reader = BufReader::new(input.take((LIMIT + 8192) as u64));
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let route = (parts.next(), parts.next());
    let (mut auth, mut length, mut bytes) = (false, None, line.len());
    loop {
        let mut h = String::new();
        let n = reader.read_line(&mut h)?;
        bytes += n;
        ensure!(n > 0 && bytes <= 8192, "invalid HTTP headers");
        if h == "\r\n" {
            break;
        }
        let (k, v) = h.split_once(':').context("invalid header")?;
        match k.to_ascii_lowercase().as_str() {
            "authorization" => auth = v.trim().strip_prefix("Bearer ") == Some(token),
            "content-length" => {
                ensure!(length.is_none(), "duplicate length");
                length = Some(v.trim().parse::<usize>()?)
            }
            "transfer-encoding" => bail!("chunked requests unsupported"),
            _ => {}
        }
    }
    if !auth {
        return Ok((401, json!({"ok":false,"error":"unauthorized"})));
    }
    let v = match route {
        (Some("GET"), Some("/health")) => return Ok((200, json!({"ok":true}))),
        (Some("GET"), Some("/state")) => json!({"op":"getState"}),
        (Some("POST"), Some("/command")) => {
            let len = length.context("missing Content-Length")?;
            ensure!(len <= LIMIT, "request too large");
            let mut b = vec![0; len];
            reader.read_exact(&mut b)?;
            serde_json::from_slice(&b)?
        }
        _ => return Ok((404, json!({"ok":false,"error":"unknown route"}))),
    };
    let reply = call(v)?;
    Ok((if reply["ok"] == true { 200 } else { 400 }, reply))
}
pub struct Guard {
    #[cfg(unix)]
    socket: Option<(PathBuf, u64, u64)>,
}
#[cfg(unix)]
impl Drop for Guard {
    fn drop(&mut self) {
        use std::os::unix::fs::MetadataExt;
        if let Some((path, dev, ino)) = &self.socket {
            if std::fs::symlink_metadata(path).is_ok_and(|m| m.dev() == *dev && m.ino() == *ino) {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}
#[cfg(unix)]
fn bind(path: PathBuf) -> Result<(std::os::unix::net::UnixListener, Guard)> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let listener = std::os::unix::net::UnixListener::bind(&path)?;
    let m = std::fs::symlink_metadata(&path)?;
    let guard = Guard {
        socket: Some((path.clone(), m.dev(), m.ino())),
    };
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    Ok((listener, guard))
}
pub fn start(options: Options, proxy: Proxy) -> Result<Option<Guard>> {
    if let Some(addr) = options.http {
        let server = TcpListener::bind(addr)?;
        let token = if let Some(t) = options.token {
            t
        } else {
            let mut bytes = [0; 24];
            getrandom::fill(&mut bytes).map_err(|_| anyhow::anyhow!("random token unavailable"))?;
            let t = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
            eprintln!("Control token: {t}");
            t
        };
        eprintln!("Control HTTP: {}", server.local_addr()?);
        let p = proxy.clone();
        thread::spawn(move || {
            for mut conn in server.incoming().flatten() {
                let _ = conn.set_read_timeout(Some(TIMEOUT));
                let _ = conn.set_write_timeout(Some(TIMEOUT));
                let (status, reply) =
                    http(&conn, &token, |v| dispatch(&p, v)).unwrap_or_else(|e| (400, error(e)));
                let body = reply.to_string();
                let _=write!(conn,"HTTP/1.1 {status} Result\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
            }
        });
    }
    if options.stdin {
        let p = proxy.clone();
        thread::spawn(move || {
            let _ = lines(io::stdin().lock(), io::stdout().lock(), |v| dispatch(&p, v));
        });
    }
    #[cfg(unix)]
    if let Some(path) = options.socket {
        let (listener, guard) = bind(path)?;
        thread::spawn(move || {
            for conn in listener.incoming().flatten() {
                let p = proxy.clone();
                thread::spawn(move || {
                    let _ = conn.set_write_timeout(Some(TIMEOUT));
                    let _ = lines(BufReader::new(&conn), &conn, |v| dispatch(&p, v));
                });
            }
        });
        return Ok(Some(guard));
    }
    Ok(None)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loopback_auth_and_routes() {
        for addr in ["0.0.0.0:8888", "127.0.0.2:8888", "[::]:8888"] {
            assert!(parse(["--control-http", addr].into_iter().map(Into::into)).is_err())
        }
        for addr in ["127.0.0.1:0", "[::1]:8080"] {
            assert!(parse(["--control-http", addr].into_iter().map(Into::into)).is_ok())
        }
        for (route, key, status) in [
            ("GET /health", "bad", 401),
            ("GET /state", "key", 200),
            ("POST /command", "key", 200),
            ("GET /bad", "key", 404),
        ] {
            let body = r#"{"op":"getState"}"#;
            let req=format!("{route} HTTP/1.1\r\nAuthorization: Bearer {key}\r\nContent-Length: {}\r\n\r\n{body}",body.len());
            let (code, _) = http(req.as_bytes(), "key", |v| {
                assert_eq!(v["op"], "getState");
                Ok(json!({"ok":true}))
            })
            .unwrap();
            assert_eq!(code, status)
        }
    }
    #[test]
    fn malformed_line_does_not_poison_stream() {
        let mut replies = vec![];
        lines(b"bad\n{}\n".as_slice(), &mut replies, Ok).unwrap();
        assert!(String::from_utf8(replies).unwrap().ends_with("\n{}\n"))
    }
    #[cfg(unix)]
    #[test]
    fn socket_permissions_and_cleanup() {
        use std::os::unix::{fs::PermissionsExt, net::UnixStream};
        let path = std::env::temp_dir().join(format!("mesh-{}.sock", std::process::id()));
        let (listener, guard) = bind(path.clone()).unwrap();
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert!(bind(path.clone()).is_err());
        let mut client = UnixStream::connect(&path).unwrap();
        let (server, _) = listener.accept().unwrap();
        writeln!(client, "{{}}").unwrap();
        client.shutdown(std::net::Shutdown::Write).unwrap();
        lines(BufReader::new(&server), &server, Ok).unwrap();
        let mut reply = String::new();
        BufReader::new(client).read_line(&mut reply).unwrap();
        assert_eq!(reply, "{}\n");
        drop(guard);
        assert!(!path.exists())
    }
}
