import type {Citation} from './card-citations.mjs';
export function renderAnswerView(message: unknown, host: {
  onSource: (source: Citation, opener: HTMLElement) => void;
  onDraft?: (text: string) => void;
  onOption?: (text: string) => boolean | Promise<boolean>;
  answered?: boolean;
  lang?: string;
  translate?: (key: string) => string;
}): HTMLElement | null;
