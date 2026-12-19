// 给安装包另存一份带版本号的名字，plugin.zip 保留给 Release 与安装器使用。
import { copyFileSync, readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
if (!version) throw new Error("plugin.json 缺少 version");
copyFileSync("dist/plugin.zip", `dist/time-ledger-${version}.zip`);
console.log(`dist/time-ledger-${version}.zip`);
