# Single sign-on from the portal

**For:** the developer of the existing portal where Swachhta Marshals and state office staff already log in with an id and password.

The app has no login screen of its own. A user logs in on the portal, taps **Swachhta Marshal**, and the portal sends them to the app already signed in, on their own ULB.

## What the portal does

When the user taps the link:

1. Build a JSON Web Token (JWT), signed with **HS256** and the shared secret `SSO_SECRET`.
2. Redirect the browser to:

```
https://<app address>/sso#token=<JWT>
```

The token goes after `#` (the fragment) so it is never sent to any server log or kept in history. The app reads it, sends it to its own API once, and removes it from the address bar.

## Token claims

| Claim | Required | Value |
|---|---|---|
| `iss` | yes | `swachhta-portal` (or the value set in `SSO_ISSUER`) |
| `aud` | yes | `swachhta-marshal-app` (or `SSO_AUDIENCE`) |
| `sub` | yes | The portal's user id. It must stay the same for that person; the app keys their records on it. |
| `name` | yes | Display name, e.g. `Ramesh Patel` |
| `role` | yes | `sm` for a Swachhta Marshal, `state_admin` for state office staff |
| `ulb_code` | for `sm` | The ULB's 6-digit code as used in SSK, e.g. `802445` (Bhuj). The marshal only ever sees this ULB. |
| `mobile` | no | Shown to the state office so they can call the marshal |
| `iat` | yes | Issued-at, Unix seconds |
| `exp` | yes | Expiry, Unix seconds. **At most 5 minutes after `iat`.** |
| `jti` | yes | A random unique id (e.g. a UUID). Each token works **once**. |

## What the app checks

- Signature with `SSO_SECRET`, `iss`, `aud`, and expiry (tokens valid for more than 5 minutes are refused).
- `jti` not used before. A copied or bookmarked link stops working after the first use.
- `role` is `sm` or `state_admin`; for `sm`, `ulb_code` is a known ULB.

When the checks pass, the app stores or updates the user (name, role, ULB, mobile) and starts a session of 14 hours. When it expires, the user opens the app from the portal again.

When a check fails, the user sees a plain message, for example *"Login link has expired. Open the app again from the portal."*

## Examples

**PHP** (firebase/php-jwt):

```php
use Firebase\JWT\JWT;
$now = time();
$token = JWT::encode([
  'iss' => 'swachhta-portal', 'aud' => 'swachhta-marshal-app',
  'sub' => (string)$user->id, 'name' => $user->name, 'role' => 'sm',
  'ulb_code' => $user->ulb_code, 'mobile' => $user->mobile,
  'iat' => $now, 'exp' => $now + 300, 'jti' => bin2hex(random_bytes(16)),
], getenv('SSO_SECRET'), 'HS256');
header('Location: https://<app address>/sso#token=' . $token);
```

**Java** (jjwt):

```java
String token = Jwts.builder()
  .issuer("swachhta-portal").audience().add("swachhta-marshal-app").and()
  .subject(user.getId()).claim("name", user.getName()).claim("role", "sm")
  .claim("ulb_code", user.getUlbCode()).claim("mobile", user.getMobile())
  .issuedAt(new Date()).expiration(new Date(System.currentTimeMillis() + 300_000))
  .id(UUID.randomUUID().toString())
  .signWith(Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8))).compact();
response.sendRedirect("https://<app address>/sso#token=" + token);
```

**Node.js:** see `backend/tools/make-sso-token.ts`. It is also a quick way to test without the portal:

```bash
cd backend
SSO_SECRET=<same secret> npm run sso-token -- --role sm --ulb 802445 --sub 12345 --name "Ramesh Patel"
# prints the link to open
```

## The secret

- `SSO_SECRET` is a random string of at least 32 characters, e.g. `openssl rand -base64 48`.
- The portal and the app server both hold it. It never goes into the browser, the APK, Git or an email.
- To rotate it, change it on both sides at the same time. Sessions already open keep working until they expire; only new logins use the new secret.

## Roles

| Role | Lands on | Can see |
|---|---|---|
| `sm` | `/` (marshal app) | Their own ULB: today's duty, today's 2 random GVPs, their inspections and history |
| `state_admin` | `/admin` (state dashboard) | Every ULB, every day, photos, routes, Excel export |

To add a district or zone officer later, add a role (e.g. `district_admin` with a `district` claim) and filter the dashboard queries by it. See `docs/DEVELOPER.md`.
