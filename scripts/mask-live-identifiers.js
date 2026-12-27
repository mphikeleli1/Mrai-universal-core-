for (const name of ["MRAI_TEST_CHAT_ID_1", "MRAI_TEST_CHAT_ID_2", "MRAI_TEST_CHAT_ID_3"]) {
  const value = process.env[name];
  if (!value) continue;
  process.stdout.write("::add-mask::" + value + "\n");
  const digitsOnly = value.replace(/\\D/g, "");
  if (digitsOnly) process.stdout.write("::add-mask::" + digitsOnly + "\n");
}
const databaseId = process.env.MRAI_LIVE_D1_DATABASE_ID;
if (databaseId) process.stdout.write("::add-mask::" + databaseId + "\n");
