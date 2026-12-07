# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Boulevard** — such as an authentication/JWT bypass, server-authoritative game-state exploit, WebSocket abuse, injection flaw, or data exposure — **please do not open a public GitHub issue**.

Instead, please report it privately using **GitHub Security Advisories** ("Report a vulnerability" under the repository's **Security** tab) with:

- A clear description of the issue and potential impact
- Steps to reproduce or a minimal proof of concept
- Any suggested fix or mitigation, if you have one

We will acknowledge reports as quickly as possible and coordinate a fix before public disclosure.

## Production Deployment Security Checklist

When self-hosting Boulevard in production:

- Set a cryptographically random `JWT_SECRET` (32+ characters) — never deploy with the example placeholder value.
- Use strong, unique `POSTGRES_PASSWORD` credentials and restrict PostgreSQL and Redis ports to private networks.
- Restrict `CORS_ORIGINS` strictly to your deployed frontend origin(s).
- Serve the application behind HTTPS / WSS with TLS termination at your reverse proxy or CDN.
