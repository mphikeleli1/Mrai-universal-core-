const requiredNames = process.argv.slice(2);

if (requiredNames.length === 0 || requiredNames.some(name => !/^[A-Z][A-Z0-9_]*$/.test(name))) {
  process.stderr.write("Required secret names are missing or invalid.\\n");
  process.exit(2);
}

const missing = [];
const malformed = [];

for (const name of requiredNames) {
  const value = process.env[name];
  let status = "PASS";

  if (typeof value !== "string" || value.length === 0) {
    status = "MISSING";
    missing.push(name);
  } else if (
    name === "CLOUDFLARE_ACCOUNT_ID" && !/^[a-f0-9]{32}$/i.test(value) ||
    name === "CLOUDFLARE_API_TOKEN" && (value.length < 20 || value.trim() !== value)
  ) {
    status = "MALFORMED";
    malformed.push(name);
  }

  process.stdout.write(name + ": " + status + "\\n");
}

if (missing.length > 0 || malformed.length > 0) {
  process.stderr.write("Confirm the GitHub environment name is exactly mrai-live.\\n");
  if (missing.length > 0) process.stderr.write("Missing secrets: " + missing.join(", ") + "\\n");
  if (malformed.length > 0) process.stderr.write("Malformed secrets: " + malformed.join(", ") + "\\n");
  process.exitCode = 1;
}
