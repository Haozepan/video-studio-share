// 重新生成 src/registry.ts（扫描 films/*/scenes/*.tsx）。给新片加了场景文件后运行一次：node studio/registry.mjs
import { writeRegistry } from "./lib/films.mjs";
console.log("已更新", writeRegistry());
