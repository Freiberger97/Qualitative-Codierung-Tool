/** MIME-Typen für Drag & Drop innerhalb der Anwendung. */
export const CODE_MIME = 'application/x-qualicode-code';
export const SELECTION_MIME = 'application/x-qualicode-selection';
export const DOC_MIME = 'application/x-qualicode-document';

/** Aktuell gezogener Code (dataTransfer ist während dragover nicht lesbar). */
export const dragState: { codeId: string | null } = { codeId: null };
