import { describe, expect, it } from 'vitest';
import { youtubeVideoId } from '../../src/learn/youtube.js';

describe('youtubeVideoId', () => {
  it('takes the id from the YouTube address forms', () => {
    for (const url of [
      'https://youtu.be/abcDEF12345',
      'youtu.be/abcDEF12345?si=x',
      'https://www.youtube.com/watch?v=abcDEF12345&t=10',
      'https://m.youtube.com/shorts/abcDEF12345',
      'https://www.youtube-nocookie.com/embed/abcDEF12345',
      'https://youtube.com/live/abcDEF12345',
    ])
      expect(youtubeVideoId(url)).toBe('abcDEF12345');
  });

  it('refuses everything else', () => {
    for (const url of [
      'https://evil.example/watch?v=abcDEF12345',
      'https://youtube.com.evil.example/watch?v=abcDEF12345',
      'https://youtube.com@evil.example/watch?v=abcDEF12345',
      'https://youtube.com/watch?v=curto',
      'https://youtube.com/channel/abcDEF12345',
      'javascript:alert(1)',
      '',
    ])
      expect(youtubeVideoId(url)).toBeNull();
  });
});
