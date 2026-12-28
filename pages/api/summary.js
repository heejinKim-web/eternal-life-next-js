import { GoogleGenAI } from "@google/genai";

// Initialize Google Generative AI client. Set GOOGLE_API_KEY in your .env.local
const client = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function retryRequest(request, maxRetries = 3) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (err) {
      const status = Number(err.status ?? err.code);

      const retryable = [429, 500, 502, 503, 504].includes(status);

      if (!retryable || attempt >= maxRetries) {
        throw err;
      }

      const delay = 1000 * Math.pow(2, attempt);

      console.log(
        `Gemini API 재시도 ${attempt + 1}/${maxRetries}, ${delay}ms 대기`,
      );

      await sleep(delay);
    }
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: "no text provided" });

    const prompt = `
사용자의 문답(문자열)을 바탕으로 아래 세가지를 만들어주세요.
1) 영생 가치 지도: 핵심 키워드 5~10개를 쉼표로 나열.
2) 영생 속 나의 정체성 선언문: 짧고 시적인 1문장.
3) 회고 에세이: 사용자의 어투를 부분 반영하되, 명상적·서사적으로 3~5문단.

--- 사용자 입력 ---
${text}
--- 출력 형식 ---
[VALUES] 키워드1, 키워드2, ...
[IDENTITY] 선언문
[ESSAY] (여기에 에세이)
`;

    // The @google/genai client expects contents formatted with a text part.
    // Use a simple text part so the request satisfies the required 'data' field.
    const completion = await retryRequest(() =>
      client.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: [
          {
            parts: [
              {
                type: "text",
                text: prompt,
              },
            ],
          },
        ],
      }),
    );

    // Log raw response for debugging (check server console)
    console.log("Gemini raw response:", JSON.stringify(completion, null, 2));

    // Try to extract the main generated text from Gemini API response
    // Gemini 2.5 typically returns: { candidates: [{ content: { parts: [{ text: "..." }] } }] }
    const out =
      completion.candidates?.[0]?.content?.parts?.[0]?.text ||
      completion.output?.[0]?.content?.[0]?.text ||
      completion.result?.output_text ||
      completion.choices?.[0]?.message?.content ||
      "";

    if (!out) {
      console.error(
        "No text extracted from Gemini response. Full response:",
        completion,
      );
      return res
        .status(500)
        .json({ error: "Failed to extract text from AI response" });
    }
    // 단순 파싱: 태그로 분리
    const valuesMatch = out.match(/\[VALUES\]\s*([^\n\r]+)/i);
    const identityMatch = out.match(/\[IDENTITY\]\s*([^\n\r]+)/i);
    const essayMatch = out.match(/\[ESSAY\]\s*([\s\S]+)/i);

    const valuesText = valuesMatch ? valuesMatch[1].trim() : "";
    const identityText = identityMatch ? identityMatch[1].trim() : "";
    const essayText = essayMatch ? essayMatch[1].trim() : "";

    const values = valuesText
      ? valuesText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    res
      .status(200)
      .json({ values, identity: identityText, summary: essayText });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || "server error" });
  }
}
