(function (root) {
  'use strict';

  const SYLLABLE_FIRST = 0xAC00;
  const SYLLABLE_LAST = 0xD7A3;
  const COMPAT_FIRST = 0x3131;
  const COMPAT_LAST = 0x318E;
  const LATIN = /\p{Script=Latin}/u;

  const CHOSEONG_KEYS = [
    'r', 'R', 's', 'e', 'E', 'f', 'a', 'q', 'Q', 't',
    'T', 'd', 'w', 'W', 'c', 'z', 'x', 'v', 'g'
  ];
  const JUNGSEONG_KEYS = [
    'k', 'o', 'i', 'O', 'j', 'p', 'u', 'P', 'h', 'hk', 'ho',
    'hl', 'y', 'n', 'nj', 'np', 'nl', 'b', 'm', 'ml', 'l'
  ];
  const JONGSEONG_KEYS = [
    '', 'r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'f', 'fr', 'fa',
    'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'qt', 't', 'T', 'd',
    'w', 'c', 'z', 'x', 'v', 'g'
  ];
  const COMPAT_KEYS = {
    'ㄱ': 'r', 'ㄲ': 'R', 'ㄳ': 'rt', 'ㄴ': 's', 'ㄵ': 'sw', 'ㄶ': 'sg',
    'ㄷ': 'e', 'ㄸ': 'E', 'ㄹ': 'f', 'ㄺ': 'fr', 'ㄻ': 'fa', 'ㄼ': 'fq',
    'ㄽ': 'ft', 'ㄾ': 'fx', 'ㄿ': 'fv', 'ㅀ': 'fg', 'ㅁ': 'a', 'ㅂ': 'q',
    'ㅃ': 'Q', 'ㅄ': 'qt', 'ㅅ': 't', 'ㅆ': 'T', 'ㅇ': 'd', 'ㅈ': 'w',
    'ㅉ': 'W', 'ㅊ': 'c', 'ㅋ': 'z', 'ㅌ': 'x', 'ㅍ': 'v', 'ㅎ': 'g',
    'ㅏ': 'k', 'ㅐ': 'o', 'ㅑ': 'i', 'ㅒ': 'O', 'ㅓ': 'j', 'ㅔ': 'p',
    'ㅕ': 'u', 'ㅖ': 'P', 'ㅗ': 'h', 'ㅛ': 'y', 'ㅜ': 'n', 'ㅠ': 'b',
    'ㅡ': 'm', 'ㅣ': 'l', 'ㅘ': 'hk', 'ㅙ': 'ho', 'ㅚ': 'hl', 'ㅝ': 'nj',
    'ㅞ': 'np', 'ㅟ': 'nl', 'ㅢ': 'ml'
  };
  const CHOSEONG_KEY_SET = new Set(CHOSEONG_KEYS);

  let sharedSegmenter = null;

  function graphemes(text) {
    if (root.Indexer && typeof root.Indexer.graphemes === 'function') {
      return root.Indexer.graphemes(text);
    }
    const result = [];
    if (typeof Intl.Segmenter === 'function') {
      sharedSegmenter ||= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      for (const item of sharedSegmenter.segment(text)) {
        result.push({ text: item.segment, start: item.index });
      }
      return result;
    }
    let offset = 0;
    for (const character of text) {
      result.push({ text: character, start: offset });
      offset += character.length;
    }
    return result;
  }

  function isSyllable(text) {
    if (text.length !== 1) return false;
    const code = text.charCodeAt(0);
    return code >= SYLLABLE_FIRST && code <= SYLLABLE_LAST;
  }

  function isCompatJamo(text) {
    if (text.length !== 1) return false;
    const code = text.charCodeAt(0);
    return code >= COMPAT_FIRST && code <= COMPAT_LAST;
  }

  function hasHangul(text) {
    if (typeof text !== 'string' || !text) return false;
    for (let i = 0; i < text.length;) {
      const code = text.codePointAt(i);
      if ((code >= SYLLABLE_FIRST && code <= SYLLABLE_LAST) ||
          (code >= COMPAT_FIRST && code <= COMPAT_LAST)) return true;
      i += code > 0xFFFF ? 2 : 1;
    }
    return false;
  }

  function syllableKeys(text) {
    const index = text.charCodeAt(0) - SYLLABLE_FIRST;
    const cho = Math.floor(index / 588);
    const jung = Math.floor((index % 588) / 28);
    const jong = index % 28;
    return CHOSEONG_KEYS[cho] + JUNGSEONG_KEYS[jung] + JONGSEONG_KEYS[jong];
  }

  function jamoKeys(part) {
    if (isSyllable(part)) return syllableKeys(part);
    const compat = COMPAT_KEYS[part];
    if (compat) return compat;
    let mapped = '';
    for (const character of part) {
      mapped += LATIN.test(character) ? character.toLowerCase() : character;
    }
    return mapped;
  }

  function jamoQuery(text) {
    if (typeof text !== 'string' || !text) return '';
    let query = '';
    for (const part of graphemes(text)) query += jamoKeys(part.text);
    return query;
  }

  function syllableChosungKey(part) {
    return CHOSEONG_KEYS[Math.floor((part.charCodeAt(0) - SYLLABLE_FIRST) / 588)];
  }

  // Query mapping: syllables are rejected (they belong to the literal/jamo
  // paths); only ASCII 초성 keys and compatibility consonant jamo are valid.
  // Run scanning passes allowSyllable so composed syllables still contribute
  // their internal 초성.
  function chosungKeys(part, allowSyllable = false) {
    if (isSyllable(part)) return allowSyllable ? syllableChosungKey(part) : null;
    const compat = COMPAT_KEYS[part];
    if (compat) {
      for (const key of compat) {
        if (!CHOSEONG_KEY_SET.has(key)) return null;
      }
      return compat;
    }
    if (part.length === 1) {
      if (part >= 'A' && part <= 'Z') return null;
      if (part >= 'a' && part <= 'z') return CHOSEONG_KEY_SET.has(part) ? part : null;
    }
    return null;
  }

  function chosungQuery(text) {
    if (typeof text !== 'string') return null;
    if (!text) return '';
    let query = '';
    for (const part of graphemes(text)) {
      const keys = chosungKeys(part.text);
      if (keys === null) return null;
      query += keys;
    }
    return query;
  }

  // Builds consecutive runs of Hangul units (syllables or compatibility jamo)
  // and exposes each unit's double-beolsik key stream plus source offsets.
  function unitRuns(text, consonantsOnly) {
    const parts = graphemes(text);
    const runs = [];
    let run = null;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      let keys = null;
      if (isSyllable(part.text)) {
        keys = consonantsOnly ? chosungKeys(part.text, true) : syllableKeys(part.text);
      } else if (isCompatJamo(part.text) && COMPAT_KEYS[part.text]) {
        keys = consonantsOnly ? chosungKeys(part.text) : COMPAT_KEYS[part.text];
      }
      if (keys === null) {
        run = null;
        continue;
      }
      const unit = {
        start: part.start,
        end: i + 1 < parts.length ? parts[i + 1].start : text.length,
        keys
      };
      if (!run) {
        run = { units: [], stream: [], starts: [] };
        runs.push(run);
      }
      run.starts.push(run.stream.length);
      run.units.push(unit);
      for (const key of keys) run.stream.push(key);
    }
    return runs;
  }

  function scanRuns(text, keys, consonantsOnly) {
    const results = [];
    if (!keys.length) return results;
    for (const run of unitRuns(text, consonantsOnly)) {
      for (let unit = 0; unit < run.units.length; unit += 1) {
        const from = run.starts[unit];
        if (from + keys.length > run.stream.length) continue;
        let matched = true;
        for (let offset = 0; offset < keys.length; offset += 1) {
          if (run.stream[from + offset] !== keys[offset]) {
            matched = false;
            break;
          }
        }
        if (!matched) continue;
        let unitEnd = unit;
        let remaining = keys.length;
        while (remaining > 0) {
          const width = run.units[unitEnd].keys.length;
          if (remaining <= width) {
            remaining = 0;
            break;
          }
          remaining -= width;
          unitEnd += 1;
        }
        const end = run.units[unitEnd].end;
        const after = from + keys.length;
        results.push({
          start: run.units[unit].start,
          end,
          nextKey: after < run.stream.length ? run.stream[after] : undefined
        });
      }
    }
    return results;
  }

  function jamoMatches(text, query) {
    if (typeof text !== 'string' || typeof query !== 'string' || !text || !query) return [];
    const keys = Array.from(jamoQuery(query));
    return scanRuns(text, keys, false);
  }

  function chosungMatches(text, query) {
    if (typeof text !== 'string' || typeof query !== 'string' || !text || !query) return [];
    // Normalize the query through chosungQuery so ASCII 초성 keys and
    // compatibility jamo both map to the same key column. Composed-syllable
    // queries yield null here and fall through to the literal/jamo paths.
    const mapped = chosungQuery(query);
    if (!mapped) return [];
    return scanRuns(text, Array.from(mapped), true);
  }

  root.Hangul = { hasHangul, jamoQuery, chosungQuery, jamoMatches, chosungMatches };
})(globalThis.VimFlash = globalThis.VimFlash || {});
