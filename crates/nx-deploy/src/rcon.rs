//! Source RCON, as Minecraft speaks it: `enable-rcon=true`, `rcon.port`,
//! `rcon.password` in server.properties.

use crate::{Error, Result};
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

const LOGIN: i32 = 3;
const COMMAND: i32 = 2;
/// Minecraft refuses longer commands over RCON.
const MAX_COMMAND: usize = 1446;

pub struct Rcon {
    stream: TcpStream,
    next: i32,
}

fn net(e: std::io::Error) -> Error {
    Error::Network(e.to_string())
}

impl Rcon {
    pub fn connect(host: &str, port: u16, password: &str) -> Result<Rcon> {
        let addr = (host.trim(), port).to_socket_addrs().map_err(net)?.next().ok_or_else(|| Error::Network(host.to_string()))?;
        let stream = TcpStream::connect_timeout(&addr, Duration::from_secs(10)).map_err(net)?;
        stream.set_read_timeout(Some(Duration::from_secs(15))).map_err(net)?;
        stream.set_write_timeout(Some(Duration::from_secs(15))).map_err(net)?;
        let mut rcon = Rcon { stream, next: 1 };
        let id = rcon.send(LOGIN, password)?;
        // The server answers a login with the same id, or -1 for a wrong password.
        let (got, _, _) = rcon.receive()?;
        if got == -1 || got != id {
            return Err(Error::RconAuth(String::new()));
        }
        Ok(rcon)
    }

    fn send(&mut self, kind: i32, body: &str) -> Result<i32> {
        let id = self.next;
        self.next += 1;
        let mut packet = Vec::with_capacity(body.len() + 14);
        packet.extend_from_slice(&(body.len() as i32 + 10).to_le_bytes());
        packet.extend_from_slice(&id.to_le_bytes());
        packet.extend_from_slice(&kind.to_le_bytes());
        packet.extend_from_slice(body.as_bytes());
        packet.extend_from_slice(&[0, 0]);
        self.stream.write_all(&packet).map_err(net)?;
        Ok(id)
    }

    fn receive(&mut self) -> Result<(i32, i32, String)> {
        let mut head = [0u8; 4];
        self.stream.read_exact(&mut head).map_err(net)?;
        let len = i32::from_le_bytes(head);
        if !(10..=1 << 20).contains(&len) {
            return Err(Error::Rcon(format!("packet length {len}")));
        }
        let mut rest = vec![0u8; len as usize];
        self.stream.read_exact(&mut rest).map_err(net)?;
        let id = i32::from_le_bytes(rest[0..4].try_into().unwrap_or_default());
        let kind = i32::from_le_bytes(rest[4..8].try_into().unwrap_or_default());
        let body = String::from_utf8_lossy(&rest[8..rest.len() - 2]).into_owned();
        Ok((id, kind, body))
    }

    /// Runs one console command and returns the server's reply.
    pub fn command(&mut self, command: &str) -> Result<String> {
        if command.len() > MAX_COMMAND {
            return Err(Error::Rcon(format!("command longer than {MAX_COMMAND} bytes")));
        }
        let id = self.send(COMMAND, command)?;
        loop {
            let (got, _, body) = self.receive()?;
            if got == id {
                return Ok(body);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn packet(id: i32, kind: i32, body: &str) -> Vec<u8> {
        let mut p = (body.len() as i32 + 10).to_le_bytes().to_vec();
        p.extend_from_slice(&id.to_le_bytes());
        p.extend_from_slice(&kind.to_le_bytes());
        p.extend_from_slice(body.as_bytes());
        p.extend_from_slice(&[0, 0]);
        p
    }

    fn read(stream: &mut TcpStream) -> Option<(i32, i32, String)> {
        let mut head = [0u8; 4];
        stream.read_exact(&mut head).ok()?;
        let mut rest = vec![0u8; i32::from_le_bytes(head) as usize];
        stream.read_exact(&mut rest).ok()?;
        Some((i32::from_le_bytes(rest[0..4].try_into().ok()?), i32::from_le_bytes(rest[4..8].try_into().ok()?), String::from_utf8(rest[8..rest.len() - 2].to_vec()).ok()?))
    }

    /// A server that takes `secret` and echoes commands back.
    fn server() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                std::thread::spawn(move || {
                    let Some((id, LOGIN, password)) = read(&mut stream) else { return };
                    let _ = stream.write_all(&packet(if password == "secret" { id } else { -1 }, 2, ""));
                    while let Some((id, _, command)) = read(&mut stream) {
                        let _ = stream.write_all(&packet(id, 0, &format!("done: {command}")));
                    }
                });
            }
        });
        port
    }

    #[test]
    fn logs_in_and_runs_commands() {
        let port = server();
        let mut rcon = Rcon::connect("127.0.0.1", port, "secret").unwrap();
        assert_eq!(rcon.command("dm reload").unwrap(), "done: dm reload");
        assert_eq!(rcon.command("ажлб").unwrap(), "done: ажлб");
        assert!(matches!(Rcon::connect("127.0.0.1", port, "wrong"), Err(Error::RconAuth(_))));
        assert!(matches!(rcon.command(&"x".repeat(2000)), Err(Error::Rcon(_))));
    }
}
