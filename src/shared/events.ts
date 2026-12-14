import type { VerifyResult } from '../core/beats/verify.js';

/**
 * 生成过程中推给界面的事件。
 *
 * 为什么用事件流而不是"一次返回结果"：五千字要写两三分钟，
 * 没有中间状态用户不知道它在动还是死了。进度、分段、接缝、
 * 校验、用量各自是一个事件，界面只负责显示。
 */
export type TurnEvent =
  | { t: 'plan'; calls: number; perCall: number; targetWords: number }
  | { t: 'seg-start'; i: number; total: number }
  | { t: 'delta'; i: number; text: string }
  | { t: 'seg-end'; i: number; finish: string; chars: number; trimmed: number; dropped: string | null }
  | { t: 'verify'; result: VerifyResult }
  | { t: 'usage'; promptTokens: number; completionTokens: number; cost: number }
  | {
      t: 'done';
      turnId: string;
      blockId: string;
      chars: number;
      cost: number;
      demo: boolean;
      warnings: string[];
    }
  | { t: 'error'; stage: string; message: string; retryable: boolean }
  /**
   * 模型拒绝：它没写正文，而是回了一段「我不能」。这种文本不能当正文落库，
   * 所以单独成一个事件，由界面提示换 provider 或改概要。
   */
  | { t: 'refusal'; message: string; hint: string; sample: string; provider: string; model: string };

/**
 * 大纲的流式事件。
 *
 * 和 TurnEvent 分开：大纲只有「一段文字」，不需要分段、接缝、校验那些；
 * 失败时回一份空骨架（fallback）和原因，和原来一次性接口的约定一致。
 */
export type OutlineEvent =
  | { t: 'delta'; delta: string }
  | { t: 'done'; model: string }
  | { t: 'fallback'; text: string; warning: string };
