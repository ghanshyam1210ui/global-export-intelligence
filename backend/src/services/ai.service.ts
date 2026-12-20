import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { env, integrationAvailability } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { AppError, NotFoundError } from '../utils/errors.js';

const GEMINI_TIMEOUT_MS = 25_000;

const aiAnalysisOutputSchema = z.object({
  companyRelevance: z.number().int().min(0).max(100),
  productCompatibility: z.number().int().min(0).max(100),
  importerSuitability: z.number().int().min(0).max(100),
  geographicRelevance: z.number().int().min(0).max(100),
  websiteCredibility: z.number().int().min(0).max(100),
  contactAvailability: z.number().int().min(0).max(100),
  evidenceQuality: z.number().int().min(0).max(100),
  activityIndicators: z.number().int().min(0).max(100),
  buyerSummary: z.string(),
  businessProfile: z.string(),
  compatibilityAnalysis: z.string(),
  buyerCategory: z.string(),
  potentialBuyingInterest: z.string(),
  verificationConfidence: z.string(),
  missingInformation: z.array(z.string()),
  recommendedNextAction: z.string(),
  verifiedFacts: z.array(z.string()),
  publiclyDiscoveredInfo: z.array(z.string()),
  aiGeneratedAnalysis: z.array(z.string()),
  unverifiedInfo: z.array(z.string()),
});

const marketAnalysisOutputSchema = z.object({
  opportunityScore: z.number().int().min(0).max(100),
  demandIndicator: z.string(),
  hsCodeAnalysis: z.string(),
  targetBuyerSegments: z.array(z.string()),
  regulatoryAndTariffConsiderations: z.array(z.string()),
  competitorLandscape: z.string(),
  aiGeneratedInsights: z.array(z.string()),
  recommendedEntryStrategy: z.string(),
  verificationNote: z.string(),
});

export function getScoreBand(score: number): string {
  if (score >= 90) return 'Excellent Match';
  if (score >= 75) return 'High Potential';
  if (score >= 60) return 'Medium Potential';
  if (score >= 40) return 'Low Potential';
  return 'Weak Match';
}

function getGeminiClient(): GoogleGenAI {
  if (!integrationAvailability.gemini) {
    throw new AppError(
      'Google Gemini API is not configured. Set GEMINI_API_KEY in backend/.env to enable AI intelligence features.',
      503,
      'INTEGRATION_NOT_CONFIGURED',
    );
  }
  return new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
}

export function mapGeminiError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const message = err instanceof Error ? err.message : 'Unknown Gemini API error';
  const lower = message.toLowerCase();

  if (lower.includes('timeout') || lower.includes('aborted')) {
    return new AppError('Gemini API request timed out. Please retry.', 504, 'GEMINI_TIMEOUT');
  }
  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('401') || lower.includes('unauthorized')) {
    return new AppError('Google Gemini API key is invalid or unauthorized.', 503, 'GEMINI_INVALID_API_KEY');
  }
  if (lower.includes('resource_exhausted') || lower.includes('quota') || lower.includes('429')) {
    return new AppError('Google Gemini API quota exceeded. Please try again later.', 429, 'GEMINI_QUOTA_EXCEEDED');
  }
  if (lower.includes('not_found') || lower.includes('model') && lower.includes('not found') || lower.includes('404')) {
    return new AppError(`Configured Gemini model "${env.GEMINI_MODEL}" is unavailable.`, 503, 'GEMINI_MODEL_UNAVAILABLE');
  }
  if (lower.includes('503') || lower.includes('service unavailable') || lower.includes('high demand') || lower.includes('temporarily unavailable')) {
    return new AppError(
      'Google Gemini is temporarily unavailable due to high demand. Automatic retries were attempted; please retry discovery in a few minutes.',
      503,
      'GEMINI_TEMPORARILY_UNAVAILABLE',
    );
  }
  if (lower.includes('fetch failed') || lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('network')) {
    return new AppError('Network error communicating with Google Gemini API.', 503, 'GEMINI_NETWORK_ERROR');
  }

  return new AppError('Gemini could not process the request. Please retry later.', 502, 'GEMINI_API_ERROR');
}

async function generateJsonWithTimeout<T>(prompt: string, schema: z.ZodSchema<T>) {
  const ai = getGeminiClient();

  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error('Gemini API request timeout')), GEMINI_TIMEOUT_MS);
  });

  let response;
  try {
    response = await Promise.race([
      ai.models.generateContent({
        model: env.GEMINI_MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      }),
      timeoutPromise,
    ]);
  } catch (err) {
    throw mapGeminiError(err);
  }

  const rawText = response.text ?? '';
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new AppError('Gemini returned invalid JSON response', 502, 'AI_PARSE_ERROR');
  }

  return {
    data: schema.parse(parsedJson),
    tokensUsed: response.usageMetadata?.totalTokenCount ?? null,
  };
}

export async function analyzeBuyerWithGemini(buyerId: string, userId: string, exportProductContext?: string) {
  const buyer = await prisma.buyer.findFirst({
    where: {
      id: buyerId,
      OR: [{ verificationStatus: 'VERIFIED' }, { crmProfiles: { some: { userId } } }],
    },
  });
  if (!buyer) {
    throw new NotFoundError('Buyer not found');
  }

  const prompt = `You are an expert international trade and export intelligence analyst assisting Indian exporters.
Evaluate the following buyer record strictly based on the provided data.

CRITICAL RULES:
1. NEVER invent company information, email addresses, phone numbers, import history, or verification results.
2. If information is absent, list it in "missingInformation" and "unverifiedInfo".
3. Clearly separate:
   - verifiedFacts (only items confirmed as verified in the record)
   - publiclyDiscoveredInfo (website, sourceUrl, extracted metadata present in the record)
   - aiGeneratedAnalysis (your analytical assessment based on the record)
   - unverifiedInfo (claims or fields not yet verified)

Export Product Context: ${exportProductContext || buyer.productsHandled.join(', ') || 'General Export Goods'}

Buyer Record (JSON):
${JSON.stringify(
  {
    companyName: buyer.companyName,
    website: buyer.website,
    country: buyer.country,
    city: buyer.city,
    industry: buyer.industry,
    businessCategory: buyer.businessCategory,
    buyerType: buyer.buyerType,
    productsHandled: buyer.productsHandled,
    businessEmail: buyer.businessEmail,
    publicPhone: buyer.publicPhone,
    contactPerson: buyer.contactPerson,
    linkedinUrl: buyer.linkedinUrl,
    sourceUrl: buyer.sourceUrl,
    verificationStatus: buyer.verificationStatus,
    verificationNotes: buyer.verificationNotes,
    rawExtractedData: buyer.rawExtractedData,
  },
  null,
  2,
)}

Return ONLY valid JSON matching this exact structure (all scores integers 0-100):
{
  "companyRelevance": 0,
  "productCompatibility": 0,
  "importerSuitability": 0,
  "geographicRelevance": 0,
  "websiteCredibility": 0,
  "contactAvailability": 0,
  "evidenceQuality": 0,
  "activityIndicators": 0,
  "buyerSummary": "...",
  "businessProfile": "...",
  "compatibilityAnalysis": "...",
  "buyerCategory": "...",
  "potentialBuyingInterest": "High | Medium | Low | Unknown",
  "verificationConfidence": "High | Medium | Low",
  "missingInformation": ["..."],
  "recommendedNextAction": "...",
  "verifiedFacts": ["..."],
  "publiclyDiscoveredInfo": ["..."],
  "aiGeneratedAnalysis": ["..."],
  "unverifiedInfo": ["..."]
}`;

  const { data: parsed, tokensUsed } = await generateJsonWithTimeout(prompt, aiAnalysisOutputSchema);

  const overallScore = Math.round(
    parsed.companyRelevance * 0.2 +
      parsed.productCompatibility * 0.2 +
      parsed.importerSuitability * 0.15 +
      parsed.geographicRelevance * 0.1 +
      parsed.websiteCredibility * 0.1 +
      parsed.contactAvailability * 0.1 +
      parsed.evidenceQuality * 0.1 +
      parsed.activityIndicators * 0.05,
  );
  const scoreBand = getScoreBand(overallScore);

  const analysis = await prisma.$transaction(async (tx) => {
    const created = await tx.aIAnalysis.create({
      data: {
        buyerId: buyer.id,
        userId,
        modelUsed: env.GEMINI_MODEL,
        overallScore,
        scoreBand,
        companyRelevance: parsed.companyRelevance,
        productCompatibility: parsed.productCompatibility,
        importerSuitability: parsed.importerSuitability,
        geographicRelevance: parsed.geographicRelevance,
        websiteCredibility: parsed.websiteCredibility,
        contactAvailability: parsed.contactAvailability,
        evidenceQuality: parsed.evidenceQuality,
        activityIndicators: parsed.activityIndicators,
        buyerSummary: parsed.buyerSummary,
        businessProfile: parsed.businessProfile,
        compatibilityAnalysis: parsed.compatibilityAnalysis,
        buyerCategory: parsed.buyerCategory,
        potentialBuyingInterest: parsed.potentialBuyingInterest,
        verificationConfidence: parsed.verificationConfidence,
        missingInformation: parsed.missingInformation,
        recommendedNextAction: parsed.recommendedNextAction,
        verifiedFacts: parsed.verifiedFacts,
        publiclyDiscoveredInfo: parsed.publiclyDiscoveredInfo,
        aiGeneratedAnalysis: parsed.aiGeneratedAnalysis,
        unverifiedInfo: parsed.unverifiedInfo,
        evidence: {
          sourceUrl: buyer.sourceUrl,
          website: buyer.website,
          verificationStatus: buyer.verificationStatus,
        },
        tokensUsed,
      },
    });

    await tx.buyerCRM.upsert({
      where: { userId_buyerId: { userId, buyerId: buyer.id } },
      update: { aiScore: overallScore, aiCategory: scoreBand },
      create: { userId, buyerId: buyer.id, aiScore: overallScore, aiCategory: scoreBand },
    });

    await tx.buyerActivity.create({
      data: {
        buyerId: buyer.id,
        userId,
        action: 'AI_ANALYZED',
        description: `Gemini AI score: ${overallScore}/100 (${scoreBand})`,
      },
    });

    return created;
  });

  await prisma.integrationConfig.updateMany({
    where: { providerKey: 'gemini_ai' },
    data: { isConfigured: true, isConnected: true, lastTestedAt: new Date(), lastError: null },
  });

  return analysis;
}

export async function analyzeMarketWithGemini(input: {
  productName: string;
  hsCode?: string;
  targetCountry: string;
  industry?: string;
}) {
  const prompt = `You are an international export market research analyst supporting Indian exporters.
Analyze the export market opportunity for:
- Product: ${input.productName}
- HS Code: ${input.hsCode || 'Not specified'}
- Target Country: ${input.targetCountry}
- Industry: ${input.industry || 'General Trade'}

CRITICAL RULES:
1. Do NOT fabricate official trade volume numbers or exact tariff percentages if not verified.
2. Clearly frame your output as AI-generated strategic analysis and recommend verifying exact tariffs and trade statistics against UN Comtrade, ITC Trade Map, or Indian DGFT portals.

Return ONLY valid JSON:
{
  "opportunityScore": 0,
  "demandIndicator": "...",
  "hsCodeAnalysis": "...",
  "targetBuyerSegments": ["..."],
  "regulatoryAndTariffConsiderations": ["..."],
  "competitorLandscape": "...",
  "aiGeneratedInsights": ["..."],
  "recommendedEntryStrategy": "...",
  "verificationNote": "AI-generated estimate; verify official tariff rates and trade volumes via UN Comtrade / ITC Trade Map / DGFT."
}`;

  const { data, tokensUsed } = await generateJsonWithTimeout(prompt, marketAnalysisOutputSchema);
  return {
    modelUsed: env.GEMINI_MODEL,
    isAiGeneratedEstimate: true,
    tokensUsed,
    ...data,
  };
}

export async function testGeminiConnection(): Promise<{ ok: boolean; message: string; model: string }> {
  if (!integrationAvailability.gemini) {
    return {
      ok: false,
      model: env.GEMINI_MODEL,
      message: 'GEMINI_API_KEY is not set in backend/.env',
    };
  }
  try {
    const ai = getGeminiClient();
    const res = await ai.models.generateContent({
      model: env.GEMINI_MODEL,
      contents: 'Respond with OK',
    });
    return {
      ok: Boolean(res.text),
      model: env.GEMINI_MODEL,
      message: res.text ? `Connected to Gemini (${env.GEMINI_MODEL})` : 'Empty response from Gemini',
    };
  } catch (err) {
    const mapped = mapGeminiError(err);
    return {
      ok: false,
      model: env.GEMINI_MODEL,
      message: mapped.message,
    };
  }
}
