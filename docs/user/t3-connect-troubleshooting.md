# T3 Connect troubleshooting

A T3 Connect connection passes through four stages:

1. **This device** reaches T3 Connect over the internet.
2. **T3 Connect** checks your sign-in and the host's link.
3. **The host's tunnel** (cloudflared on the host) carries the request to the host.
4. **M3 Code on the host** answers.

When a connection fails, open **Settings → Environments**, select the environment, and choose **Details**—the first failed stage identifies the cause below. On the host itself, run `t3 connect status` or check **Settings → Sharing & access**.

## The host's tunnel is offline

T3 Connect could not reach the host's tunnel. This means one of these:

- The host is asleep, turned off, or offline.
- M3 Code is not running on the host.
- The host's network blocks the tunnel. See
  [Port 7844 is blocked on the host](#port-7844-is-blocked-on-the-host).

Fix:

1. Make sure the host is awake and M3 Code runs on it.
2. On the host, run `t3 connect status`. It names the problem on the host's side.
3. If the host was offline for a long time, T3 Connect removes its tunnel. Start
   M3 Code on the host and update it to the latest version. It gets a new tunnel.

## Port 7844 is blocked on the host

`cloudflared` connects outbound to Cloudflare on **TCP and UDP port 7844** (normal web traffic still works when 7844 is blocked).

- **Tailscale exit node**: Run `tailscale set --exit-node=` on the host or allow outbound 7844 on the exit node.
- **Work VPN / firewall**: Allow outbound TCP/UDP 7844, or bypass T3 Connect by adding a direct Tailscale route ([Reach one machine several ways](./remote-access.md#reach-one-machine-several-ways)).

## The tunnel works, but M3 Code does not answer

The tunnel is up, but M3 Code didn't respond on `127.0.0.1` (crashed, starting up, port changed, or `T3CODE_HOST` bound only a non-loopback IP).

Restart M3 Code on the host (`t3 service restart` for a background service) and run `t3 connect status`.

## The T3 Connect address does not resolve or answer

The host's T3 Connect address failed DNS, TLS, connection, or timed out.

1. Make sure the host is awake and online.
2. On the host, run `t3 connect status`.
3. If the check fails only on the host, check the host's DNS, VPN, or proxy.
   If it says the host's network has an old cached answer, wait: it usually
   clears within about 30 minutes.
4. If it says the address no longer points to this machine's tunnel, the
   environment was likely removed from T3 Connect. Link it again: on a desktop
   host, turn **T3 Connect** off and on in **Settings > Sharing & access**. On a
   command-line host, run `t3 connect link`, then restart M3 Code.

## This device can't reach T3 Connect

The issue is on the client device's network:

1. Check for captive portals or dead Wi-Fi.
2. Temporarily disable VPNs, firewalls, ad blockers, or DNS filters (on iPhone, test turning off Wi-Fi **Connectivity Assist**).
3. Try another network or add a direct Tailscale route ([Reach one machine several ways](./remote-access.md#reach-one-machine-several-ways)).

## Sign-in, account, or link problems

This device's T3 Connect sign-in is not ready yet, or T3 Connect does not have
an active link between your account and the host.

- **The host is linked to a different account.** Sign in to the same T3 Connect
  account on this device and on the host. On the host, run `t3 connect logout`,
  then `t3 connect`.
- **T3 Connect is off on the host, or the host only publishes agent activity.**
  On the host, open **Settings > Sharing & access** and turn **T3 Connect** on, or
  run `t3 connect`.
- **The host was linked, but the server did not apply the link yet.** Restart
  the server on the host: quit and reopen the M3 Code desktop app, run
  `t3 service restart`, or stop `t3 serve` and run it again.
- **This device's sign-in expired, or the host no longer accepts this
  device.** Sign out of T3 Connect and sign in again.
- **This device is still loading its T3 Connect sign-in.** Wait a moment;
  M3 Code retries on its own. If it keeps waiting, reload or restart M3 Code on
  this device.
- **The host is waiting for you to approve this device.** The host requires
  approval for new devices. Approve the code this device shows from a device
  that is already connected, or run `t3 auth connect-device approve <code>` on
  the host. See [Approve new devices](./remote-access.md#approve-new-devices).
- **Your account reached its tunnel limit.** Remove an environment you do not
  use from your T3 account's T3 Connect page, or
  [link a paid T3 Chat account](./remote-access.md#more-machines-with-t3-chat)
  for a higher limit. Then restart M3 Code on the host.

## The clock is off

T3 Connect uses short-lived signed proofs. Enable automatic date and time on both the host and client device, then retry.

## The host runs an older M3 Code

Update M3 Code on the host machine ([Updating M3 Code](./updating.md)).

## T3 Connect returned an error

| Error                                            | Fix                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `environment_link_limit_exceeded` / tunnel limit | Deregister an unused host or link a paid T3 Chat account, then restart the host.                                              |
| `auth_invalid` / `invalid_bearer`                | Run `t3 connect login` (or `t3 connect logout && t3 connect`), then restart the server.                                       |
| Expired or invalid link proof                    | Sync system clock, update M3 Code, and restart.                                                                               |
| HTTP 403 (unrecognized)                          | If device approval is on, update the client and approve it; otherwise check proxies/firewalls and save any Cloudflare Ray ID. |
| HTTP 408, 429, or 5xx                            | Temporary—wait a few minutes for automatic retry.                                                                             |

After fixing a permanent error, restart the host (`t3 service restart` or restart `t3 serve`). If M3 Code stops when SSH disconnects, see [background-service troubleshooting](./background-service.md#troubleshooting).

## Report a problem

Open an issue on [GitHub](https://github.com/pingdotgg/t3code/issues) with:

- **Copy diagnostics** from the environment's **Details**
- Output of `t3 connect status` on the host
- Trace ID (if shown)
- `~/.t3/userdata/logs/relay-client.ndjson` (tunnel tokens are already stripped)
