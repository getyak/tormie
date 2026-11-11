export type Source = { record_id?: string; recordId?: string; id?: string; version: number; quote?: string; text?: string; purpose?: string; coordinate?: string; assets?: unknown[] };
export type SavedMessage = { id: string; role: string; text?: string; content?: string; status?: string; created_at?: string; sources?: Source[]; references?: Source[] };
export type ToolRequest = { id: string; service: string; tool: string; status: string; arguments: Record<string, unknown>; result?: unknown; error?: string | { message?: string } };
export type Run = { awaitingSavedMessage?: boolean; id: string; status: string; message_id?: string; partial_text?: string; reasoning?: string; created_at?: string; tool_requests?: ToolRequest[]; error?: { message?: string } };
export type ToolState = { busy: Set<string>; errors: Map<string, string>; decisions: Map<string, boolean> };
export type Snapshot = { messages: SavedMessage[]; runs: Run[]; toolState: ToolState; suppressEmpty: boolean };
export type Host = {
  sourceHTML: (source: Source, assistant: boolean) => string;
  onSource: (id: string, version: string) => void;
  onShare: (id: string) => void;
  onSelect: (id: string) => void;
  onReply: (text: string) => void;
  onSend: (text: string) => Promise<void>;
  onBrowse: () => void;
  onDecision: (id: string, approved: boolean) => Promise<void>;
};
