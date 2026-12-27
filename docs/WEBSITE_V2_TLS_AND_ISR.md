# Website Builder v2 — Custom Domain On-Demand TLS (Caddy) & ISR Revalidation

This configuration runs **Caddy On-Demand TLS** alongside HAIP's existing Nginx reverse proxy without port conflicts.

## 1. Environment Variables
Set all three in `backend/.env` (API and workers), and `SITES_REVALIDATE_SECRET` in the root `.env` too (docker compose passes it to `sites`; `sites/.env` is not read). Use the service name `sites`: the renderer refuses host names with an underscore.
```env
SITES_CNAME_TARGET=sites.genhaip.com
SITES_RENDERER_URL=http://sites:3020
SITES_REVALIDATE_SECRET=<generate-32-byte-hex-secret>
```

## 2. Caddyfile (On-Demand TLS for Custom Client Domains)
```caddyfile
{
  on_demand_tls {
    ask http://haip_api:8000/api/v1/website/public/tls-allow
    interval 2m
    burst 10
  }
}

# Match custom verified client domains (HTTPS automatically provisioned after /tls-allow returns 200)
https:// {
  tls {
    on_demand
  }
  reverse_proxy haip_sites:3020 {
    header_up X-Forwarded-Host {host}
    header_up X-Real-IP {remote_host}
  }
}
```

## 3. Docker Compose Snippet (Alongside Existing Nginx)
If Nginx already owns ports `80`/`443`, proxy unknown `server_name` hosts from Nginx to Caddy on loopback ports `8443` (or move port `443` termination to Caddy):
```yaml
services:
  caddy_sites:
    image: caddy:2-alpine
    container_name: haip_caddy_sites
    restart: unless-stopped
    ports:
      - "127.0.0.1:8080:80"
      - "127.0.0.1:8443:443"
    volumes:
      - ./Caddyfile.sites:/etc/caddy/Caddyfile:ro
      - caddy_sites_data:/data
      - caddy_sites_config:/config
    networks:
      - haip_net

volumes:
  caddy_sites_data:
  caddy_sites_config:
```

## 4. On-Demand ISR Revalidation Call
Backend calls `POST {SITES_RENDERER_URL}/api/revalidate` via `app/services/website_revalidate.py`:
```http
POST /api/revalidate
X-Revalidate-Secret: <SITES_REVALIDATE_SECRET>
Content-Type: application/json

{ "tags": ["site:www.myvilla.in", "tenant:<id>:media", "tenant:<id>:rates", "tenant:<id>:reviews"] }
```
Triggers automatically on:
- Publish / Unpublish (`site:{domain}`)
- Guest photo consent revocation (`tenant:{id}:media`)
- Rate plan / KB updates (`tenant:{id}:rates`)
- Review sync (`tenant:{id}:reviews`)
