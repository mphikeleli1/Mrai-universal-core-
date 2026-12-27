const requiredNames = process.argv.slice(2);

if (requiredNames.length === 0 || requiredNames.some(name => !/^[A-Z][A-Z0-9_]*$/.test(name))) {
  process.stderr.write("Required secret names are missing or invalid.\n");
  process.exit(2);
}

const missing = [];
for (const name of requiredNames) {
  const present = typeof process.env[name] === "string" && process.env[name].length > 0;
  process.stdout.write(name + ": " + (present ? "PASS" : "FAIL") + "\n");
  if (!present) missing.push(name);
}

if (missing.length > 0) {
  process.stderr.write("Missing required secrets: " + missing.join(", ") + "\n");
  process.exitCode = 1;
}
