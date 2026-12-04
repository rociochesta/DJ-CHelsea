import test from 'node:test';
import assert from 'node:assert/strict';
import { updatePlayback, streamPosition, streamUrl } from './secretStream.js';

test('late arrivals use elapsed server time and paused playback stays at its saved position', () => {
  assert.equal(streamPosition({ position: 120, playing: true, updatedAt: 10000 }, 15000), 125);
  assert.equal(streamPosition({ position: 120, playing: false, updatedAt: 10000 }, 15000), 120);
  assert.equal(streamPosition({ position: 120, playing: true, updatedAt: 16000 }, 15000), 120);
});

test('video URLs require HTTPS and preserve signed query parameters', () => {
  assert.equal(streamUrl(' https://example.com/movie.mp4?token=abc '), 'https://example.com/movie.mp4?token=abc');
  for (const url of ['javascript:alert(1)', 'file:///movie.mp4', 'http://example.com/movie.mp4', 'invalid']) {
    assert.throws(() => streamUrl(url));
  }
});

test('concurrent pause requests leave both viewers at the first paused position', () => {
  const movie = { playing: true, position: 12, updatedAt: 1000 };
  const first = updatePlayback(movie, 'pause', null, 3500, 120);
  const second = updatePlayback(first, 'pause', null, 4000, 120);
  assert.equal(second.playing, false);
  assert.equal(streamPosition(second, 9000), 14.5);
  assert.equal(second, first);
});