import * as z from "zod";

/** An image as the API sends it, in Base64. */
export const imageSchema = z.object({ type: z.enum(["image/png", "image/jpeg"]), content: z.base64() });

/** The address for an `img`. The security policy of the application allows `data:`, but not `blob:`. */
export const imageAddress = ({ type, content }: z.infer<typeof imageSchema>) => `data:${type};base64,${content}`;

/**
 * The same for a file that the user chose. Fails if the image is damaged or incomplete, of which an `img` would show
 * the part that there is.
 */
export async function readImage(file: File): Promise<{ address: string; width: number; height: number }> {
  const image = await createImageBitmap(file);
  const { width, height } = image;
  image.close();
  return { address: await readAddress(file), width, height };
}

const readAddress = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("The file cannot be read"));
    reader.readAsDataURL(file);
  });
