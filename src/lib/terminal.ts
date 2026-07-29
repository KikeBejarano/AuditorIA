/**
 * Utilidades de presentación en terminal.
 *
 * El color se desactiva solo cuando la salida no es un TTY (por ejemplo al
 * redirigir a un archivo o pasar por una tubería) y cuando la variable NO_COLOR
 * está presente: así los códigos de escape nunca ensucian un log guardado.
 */

const supportsColor =
  process.stdout.isTTY === true && process.env["NO_COLOR"] === undefined;

function paint(code: string, text: string): string {
  return supportsColor ? `[${code}m${text}[0m` : text;
}

/** Gris atenuado: para el razonamiento, que acompaña pero no es el contenido. */
export const dim = (text: string): string => paint("2;90", text);

/** Cian: para el JSON del informe según se escribe. */
export const cyan = (text: string): string => paint("36", text);

export const bold = (text: string): string => paint("1", text);
