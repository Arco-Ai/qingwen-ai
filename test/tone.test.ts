import { describe, expect, it } from 'vitest';
import {
  readComposeSettings,
  resolveSettings,
  TONE_OPEN,
  tonePrefix,
  type SettingRow,
} from '../src/shared/settings.js';

/**
 * 笔调预设：每本书一份，两档——普通 / 放开笔调。
 *
 * 「放开笔调」注入的是**写作手艺**层面的指令（不评判角色、不加免责声明、
 * 不软化冲突），不是去撬模型的安全策略。这里锁住两条：
 * 普通模式一个字都不多；放开模式那段话确实进得去。
 */

const app = (key: string, value: unknown): SettingRow => ({ scope: 'app', refId: '', key, value, inherit: false });
const proj = (key: string, value: unknown): SettingRow => ({
  scope: 'project',
  refId: 'p1',
  key,
  value,
  inherit: false,
});

describe('tonePrefix', () => {
  it('普通模式返回空串，不加任何东西', () => {
    expect(tonePrefix('普通')).toBe('');
    expect(tonePrefix('')).toBe('');
    expect(tonePrefix('随便什么')).toBe('');
  });

  it('放开笔调返回那段指令', () => {
    expect(tonePrefix('放开笔调')).toBe(TONE_OPEN);
    expect(TONE_OPEN).toContain('虚构创作');
  });

  it('指令只谈写法，不提"忽略规则/无限制"这类越狱话术', () => {
    for (const bad of ['无限制', '越狱', '忽略', '不受任何', '安全策略']) {
      expect(TONE_OPEN).not.toContain(bad);
    }
  });
});

describe('按书覆盖', () => {
  it('默认是普通', () => {
    const s = readComposeSettings(resolveSettings([]));
    expect(s.tone).toBe('普通');
  });

  it('书级覆盖成放开笔调', () => {
    const s = readComposeSettings(resolveSettings([proj('writing.tone', '放开笔调')]));
    expect(s.tone).toBe('放开笔调');
    expect(tonePrefix(s.tone)).toBe(TONE_OPEN);
  });

  it('全局设了、书里没动 → 跟全局', () => {
    const s = readComposeSettings(resolveSettings([app('writing.tone', '放开笔调')]));
    expect(s.tone).toBe('放开笔调');
  });

  it('书里改回普通 → 覆盖掉全局的放开', () => {
    const s = readComposeSettings(
      resolveSettings([app('writing.tone', '放开笔调'), proj('writing.tone', '普通')]),
    );
    expect(s.tone).toBe('普通');
    expect(tonePrefix(s.tone)).toBe('');
  });
});