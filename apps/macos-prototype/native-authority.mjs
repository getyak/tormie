// Consume before module initialization can discover or start an optional Agent.
export const nativeSecret=process.env.TORMIE_NATIVE_SECRET||'';
delete process.env.TORMIE_NATIVE_SECRET;
