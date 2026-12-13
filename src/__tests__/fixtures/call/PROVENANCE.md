# Call protocol goldens: provenance

The seventeen `*.json` files are **captured**, not written: two real Odoo 18
web clients (`bench_peer` as `a`, `bench_emu` as `b`), each in its own
headless Chromium with a fake 440 Hz microphone, call each other on the
ERPLibre mobile test bench. The capture hooks of the bench web peer record
the `/mail/rtc/`, `/mail/data` and `/discuss/channel/ping` requests and
answers, the data channel messages and the rtc bus notifications.

- Script: `long_test/mobile_bench_calls_smoke.py` of the ERPLibre
  repository, with the peer `script/todo/mobile_bench_callpeer.py`.
- Odoo: `odoo18.0/odoo` at commit `498ac8c454c1d142ab6df1fa8ae5b39ae3cf9e87`.
- Server: the disposable `mobile_bench` database of the test bench, freshly
  copied from its template (its STUN row points at the bench responder).

Rounds: `a` calls in the group « Bench chat », `b` answers, 20 s of audio
both ways, `a` mutes and hangs up; then `a` calls in the `a`–`b` direct chat
and `b` declines. Each file is the first matching exchange of the run.

Cleaning, done by the script: SDP bodies keep only their `v=`, `m=`,
`a=mid:`, `a=sctp-port` and direction lines; every IP address becomes a
documentation address (`192.0.2.0/24`, `2001:db8::/32`), the same one across
files; the capture timestamp `t` is dropped; the string value of a key that
opens an access (`*token`, `*uuid`, `csrf*`, `*password`, HTTP `session_id`)
becomes `"<redacted>"`. Call session ids are integers and stay.

`datachannel_info.json` carries four keys, not six: Odoo sends its first
`info` before the self session holds `isSelfMuted` and `isDeaf` (both
declared without a default in `rtc_session_model.js`), and `JSON.stringify`
drops undefined values. A decoder must accept an `info` without them.

Command, from the ERPLibre repository root, on a started bench:

```bash
.venv.erplibre/bin/python long_test/mobile_bench_calls_smoke.py \
  --root <checkout holding odoo18.0/> --capture cache/mobile_bench/call_fixtures
```

Exit 0 means every round passed and the seventeen files were written; they
are then copied here unchanged. The files are never edited by hand.
