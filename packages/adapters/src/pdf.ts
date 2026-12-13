import { PDFParse } from "pdf-parse";

export interface ExtractedPdfPage {
  pageNumber: number;
  text: string;
}

export interface ExtractedPdf {
  text: string;
  pages: ExtractedPdfPage[];
}

export async function extractPdfText(buffer: Uint8Array): Promise<ExtractedPdf> {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    const pages = (result.pages ?? []).map(
      (page: { text: string; num?: number }, index: number) => ({
        pageNumber: page.num ?? index + 1,
        text: page.text ?? "",
      }),
    );
    return {
      text: result.text ?? pages.map((page) => page.text).join("\n\n"),
      pages,
    };
  } finally {
    await parser.destroy();
  }
}
