/**
 * Reads a File into a raw base64 string (no `data:` prefix) plus its mime type, for the
 * `contentBase64` field every document/attachment upload endpoint takes
 * (records.js's uploadDocument, and Phase C's lab/imaging report attachments).
 */
export function fileToBase64(file: File): Promise<{ base64: string; mimeType: string }> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
        reader.onload = () => {
            const result = String(reader.result ?? '');
            const comma = result.indexOf(',');
            resolve({ base64: comma >= 0 ? result.slice(comma + 1) : result, mimeType: file.type || 'application/octet-stream' });
        };
        reader.readAsDataURL(file);
    });
}
