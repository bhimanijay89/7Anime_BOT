
import { GoogleGenAI } from "@google/genai";
import { getEnv } from "../config/env.js";

let client: GoogleGenAI | undefined;

/** Official Google Gemini SDK client. */
export function getGemini(): GoogleGenAI {
  client ??= new GoogleGenAI({
    apiKey: getEnv().GEMINI_API_KEY,
    apiVersion: "v1beta",
  });

  return client;
}
