const test = require('node:test');
const assert = require('node:assert/strict');

const hongguo = require('../src/native/hongguo');

test('官网兜底兼容新版字符串 vid_list', async () => {
  const data = await hongguo.fetchEpisodeListFromWeb('7710996422748802072');

  assert.equal(data.series_id, '7710996422748802072');
  assert.equal(data.total, 46);
  assert.ok(data.episodes.length > 0);
  assert.ok(data.episodes.length <= data.total);
  assert.match(data.episodes[0].vid, /^v1_[A-Za-z0-9_-]+$/);
  assert.equal(data.episodes[0].vid_index, 1);
});
