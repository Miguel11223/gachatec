const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const dep = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "deployments", "sepolia.json"), "utf8"));
const tmp = path.join(__dirname, "..", "cache", "verify-args");
fs.mkdirSync(tmp, { recursive: true });
const hardhatCli = require.resolve("hardhat/internal/cli/cli");

for (const [nombre, address] of Object.entries(dep.addresses))  {
  const argsFile = path.join(tmp, `${nombre}.js`);
  const args = dep.args?.[nombre] || [];
  fs.writeFileSync(argsFile, `module.exports = ${JSON.stringify(args)};\n`);
  console.log(`\n== ${nombre} ${address}`);
  try {
    execFileSync(
      process.execPath,
      [hardhatCli, "verify", "--network", "sepolia", "--constructor-args", argsFile, address],
      { stdio: "inherit" }
    );
  } catch (err) {
    console.log(`Aviso en ${nombre}: ${err.message}`);
  }
}