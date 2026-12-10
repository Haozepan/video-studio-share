import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listStyles, styleImage } from './library.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'video-studio-styles-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const group = path.join(root, '风格提示词', 'K_卡通画风');
  fs.mkdirSync(group, { recursive: true });
  return { root, group };
}

test('new images and updated metadata become visible without restarting', (t) => {
  const { root, group } = fixture(t);
  const md = path.join(group, 'K30_说明书线稿.md');
  fs.writeFileSync(md, '# K30 说明书线稿\n- 长什么样：极简线条\n\n## 风格提示词\n像宜家说明书，极简线条\n');
  assert.equal(listStyles(root).styles[0].img, null);
  fs.writeFileSync(path.join(group, 'K30_说明书线稿.jpg'), 'image fixture');
  fs.writeFileSync(md, '# K30 说明书线稿\n- 长什么样：装配步骤\n\n## 风格提示词\n极简线条\n');
  const updated = listStyles(root).styles[0];
  assert.equal(updated.look, '装配步骤');
  assert.match(decodeURIComponent(updated.img), /K30_说明书线稿\.jpg$/);
});

test('different library roots never share cached data', (t) => {
  const a = fixture(t), b = fixture(t);
  fs.writeFileSync(path.join(a.group, 'K1_扁平.md'), '# K1 扁平\n');
  fs.writeFileSync(path.join(b.group, 'K2_可爱.md'), '# K2 可爱\n');
  assert.equal(listStyles(a.root).styles[0].id, 'K1');
  assert.equal(listStyles(b.root).styles[0].id, 'K2');
});

test('hide empty reservations but retain named styles and their source files', (t) => {
  const { root, group } = fixture(t);
  fs.writeFileSync(path.join(group, 'M14_.md'), '# M14\n- 分类：预留\n\n## 风格提示词\n\n');
  fs.writeFileSync(path.join(group, 'K1_有名称.md'), '# K1 有名称\n\n## 风格提示词\n');
  assert.deepEqual(listStyles(root).styles.map(s => s.id), ['K1']);
  assert.ok(fs.existsSync(path.join(group, 'M14_.md')));
});

test('large libraries are complete and naturally sorted', (t) => {
  const { root, group } = fixture(t);
  for (let i = 1; i <= 342; i++) fs.writeFileSync(path.join(group, `K${i}_示例.md`), `# K${i} 示例\n`);
  const styles = listStyles(root).styles;
  assert.equal(styles.length, 342);
  assert.equal(styles[9].id, 'K10');
  assert.equal(styles[341].id, 'K342');
});

test('image paths support Unicode and reject traversal outside the library', (t) => {
  const { root, group } = fixture(t);
  const image = path.join(group, 'K30_说明书线稿.jpg');
  fs.writeFileSync(image, 'image fixture');
  assert.equal(styleImage(root, 'K_卡通画风', 'K30_说明书线稿.jpg'), image);
  assert.equal(styleImage(root, '..', '../../outside.jpg'), null);
});
