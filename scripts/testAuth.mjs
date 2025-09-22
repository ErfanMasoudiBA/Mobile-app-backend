const baseUrl = process.env.BASE_URL || "http://localhost:3000";

async function request(path, options = {}) {
  const res = await fetch(baseUrl + path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, headers: res.headers, body };
}

function extractCookie(headers, name) {
  const setCookies = headers.getSetCookie
    ? headers.getSetCookie()
    : headers.get("set-cookie");
  const list = Array.isArray(setCookies)
    ? setCookies
    : setCookies
    ? [setCookies]
    : [];
  for (const c of list) {
    const m = String(c).match(new RegExp(`^${name}=([^;]+)`));
    if (m) return m[1];
  }
  return null;
}

async function main() {
  console.log("Health check...");
  console.log(await request("/health"));

  console.log("Register...");
  const reg = await request("/auth/register", {
    method: "POST",
    body: JSON.stringify({
      email: "test@example.com",
      password: "pw",
      name: "Test",
    }),
  });
  if (!(reg.status === 201 || reg.status === 409)) {
    console.error("Register failed", reg);
    process.exit(1);
  }
  console.log(reg.status, reg.body);

  console.log("Login...");
  const login = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "test@example.com", password: "pw" }),
  });
  if (login.status !== 200) {
    console.error("Login failed", login);
    process.exit(1);
  }
  const token = extractCookie(login.headers, "token");
  if (!token) {
    console.error("No token cookie returned", login.headers);
    process.exit(1);
  }
  console.log("Got token cookie");

  console.log("Me...");
  const me = await request("/auth/me", {
    headers: { Cookie: `token=${token}` },
  });
  if (me.status !== 200) {
    console.error("Me failed", me);
    process.exit(1);
  }
  console.log(me.body);

  console.log("Logout...");
  const logout = await request("/auth/logout", {
    method: "POST",
    headers: { Cookie: `token=${token}` },
  });
  console.log(logout.status);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
