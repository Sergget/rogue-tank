'use strict';
// strip-comments.cjs — 测试用「剥注释」工具：源码形状断言（HTML / 内联脚本 / 模块）必须先剥注释再匹配，
// 否则注释里提到的键名 / id 会被当成代码判红（沿革见 scripts/test-schema.js ②b / ⑦）。
//
// 为什么不用一行正则：块注释正则 /\/\*[\s\S]*?\*\// 会把**行注释里的** `/*`（如 `tanks/*.json`）
// 当成块注释起点，一路吃到后面某个 `*/`，把中间整段代码吞掉——形状断言于是静默变空。
// 这里按行扫描并维护「是否在块注释内」状态：同一行里先出现的 `//` 优先（行注释里的 `/*` 不算块起点），
// 块注释里的 `//` 不算行注释；`://`（URL）不算注释。
// 已知局限：字符串字面量里的 `//`（且前一字符不是 `:`）仍会被当成行注释——形状断言够用。

/**
 * 剥掉 JS 源码里的行注释与块注释（保留换行，代码内容原样）。
 * @param {string} src 源码
 * @returns {string} 剥掉注释后的源码
 */
function stripComments(src) {
  const out = [];
  let inBlock = false;
  for (const line of String(src).split('\n')) {
    let i = 0, res = '';
    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf('*/', i);
        if (end < 0) { i = line.length; break; }
        inBlock = false; i = end + 2; res += ' ';
        continue;
      }
      const block = line.indexOf('/*', i);
      let lineC = line.indexOf('//', i);
      if (lineC > 0 && line[lineC - 1] === ':') lineC = line.indexOf('//', lineC + 2);   // 跳过 URL 的 ://
      if (lineC >= 0 && (block < 0 || lineC < block)) { res += line.slice(i, lineC); i = line.length; break; }
      if (block >= 0) { res += line.slice(i, block); i = block + 2; inBlock = true; res += ' '; continue; }
      res += line.slice(i); i = line.length;
    }
    out.push(res);
  }
  return out.join('\n');
}

module.exports = { stripComments };
