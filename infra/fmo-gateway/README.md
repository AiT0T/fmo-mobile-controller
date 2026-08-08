# FMO authenticated gateway

This Compose project runs on the FNOS Docker host and keeps the FMO device private.
Cloudflare Tunnel sends `fmo-device.jzqhome.top` to `http://gateway:8080`; the gateway
requires a login cookie before proxying the `/ws`, `/audio`, and `/events` WebSocket
endpoints to the LAN device.

Generate deployment-only secrets (do not commit their output):

```bash
node -e "const c=require('node:crypto'),p=process.argv[1],s=c.randomBytes(16).toString('hex');console.log('salt='+s);console.log('hash='+c.scryptSync(p,s,32).toString('hex'));console.log('session='+c.randomBytes(32).toString('hex'))" 'choose-a-strong-password'
```

Copy `.env.example` to `.env`, insert the tunnel token, and replace the three
`CHANGE_ME` values in `compose.yaml` with the generated salt, hash, and session secret.
The production deployment must not publish port 8080 to the LAN or Internet.

The login cookie uses Chrome's practical maximum lifetime of 400 days and is
renewed whenever the authenticated gateway page is opened. Regular users do
not need to enter the password again unless cookies are cleared or the gateway
session secret is rotated.
