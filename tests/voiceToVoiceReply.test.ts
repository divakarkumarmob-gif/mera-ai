import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@whiskeysockets/baileys", () => ({
  downloadMediaMessage: vi.fn().mockResolvedValue(Buffer.from("RIFFmockvoicedata")),
  proto: { WebMessageInfo: {} },
}));

import { voiceBridgeService, VoiceBridgeService } from "../src/services/voiceBridgeService";
import { whatsappMediaRouter } from "../src/services/whatsapp/whatsappMediaRouter";
import { QuotedMessageContext } from "../src/services/whatsapp/whatsappTypes";

describe("Voice-to-Voice, Swipe-to-Read, and Swipe-to-Transcribe Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "mock-gemini-key";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Should generate speech via Google Gemini TTS for voice responses", async () => {
    const dummyPcm = Buffer.alloc(480, 0x1a);
    const dummyBase64 = dummyPcm.toString("base64");

    const spyFetch = vi.spyOn(global, "fetch").mockImplementation(async (url: any) => {
      if (typeof url === "string" && url.includes("gemini-3.1-flash-tts")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: "audio/wav",
                        data: dummyBase64,
                      },
                    },
                  ],
                },
              },
            ],
          }),
        } as any;
      }
      return { ok: false, status: 404, text: async () => "Not Found" } as any;
    });

    const res = await voiceBridgeService.geminiTTS("Namaste, main Friday bol rahi hoon", "Aoede");
    expect(res).not.toBeNull();
    expect(res?.modelUsed).toBe("gemini-3.1-flash-tts");
    expect(res?.buffer).toBeDefined();
    expect(res?.mimeType).toBe("audio/wav");

    spyFetch.mockRestore();
  });

  it("2. Quoted voice note with 'stt' / 'transcript' / 'text' should trigger STT and return transcription immediately", async () => {
    const mockQuotedMessage: QuotedMessageContext = {
      isReply: true,
      sender: "Rohan",
      senderPhone: "919876543210",
      text: "[Voice Note]",
      mediaType: "audio",
      rawQuotedMessage: {
        audioMessage: {
          mimetype: "audio/ogg; codecs=opus",
        },
      },
    };

    // Mock transcribeAudio
    const transcribeSpy = vi
      .spyOn(voiceBridgeService, "transcribeAudio")
      .mockResolvedValue("Kal sham ko 5 baje meeting rakhte hain");

    const sentMessages: { jid: string; text: string }[] = [];
    const sendMsgFn = async (jid: string, text: string) => {
      sentMessages.push({ jid, text });
    };
    const sendMediaFn = async () => {};
    const sendVoiceFn = async () => {};

    // Test with "stt"
    const handledSTT = await whatsappMediaRouter.handleQuotedMediaSummary(
      "919876543210@s.whatsapp.net",
      "stt",
      mockQuotedMessage,
      {},
      null,
      sendMsgFn,
      sendMediaFn,
      sendVoiceFn,
      false
    );

    expect(handledSTT).toBe(true);
    const sttMsg = sentMessages.find((m) => m.text.includes("Voice Note Transcription (STT)"));
    expect(sttMsg).toBeDefined();
    expect(sttMsg?.text).toContain("Kal sham ko 5 baje meeting rakhte hain");

    // Test with "transcript"
    sentMessages.length = 0;
    const handledTranscript = await whatsappMediaRouter.handleQuotedMediaSummary(
      "919876543210@s.whatsapp.net",
      "transcript",
      mockQuotedMessage,
      {},
      null,
      sendMsgFn,
      sendMediaFn,
      sendVoiceFn,
      false
    );

    expect(handledTranscript).toBe(true);
    const transcriptMsg = sentMessages.find((m) => m.text.includes("Voice Note Transcription (STT)"));
    expect(transcriptMsg).toBeDefined();
    expect(transcriptMsg?.text).toContain("Kal sham ko 5 baje meeting rakhte hain");

    // Test with "text"
    sentMessages.length = 0;
    const handledText = await whatsappMediaRouter.handleQuotedMediaSummary(
      "919876543210@s.whatsapp.net",
      "text",
      mockQuotedMessage,
      {},
      null,
      sendMsgFn,
      sendMediaFn,
      sendVoiceFn,
      false
    );

    expect(handledText).toBe(true);
    const textMsg = sentMessages.find((m) => m.text.includes("Voice Note Transcription (STT)"));
    expect(textMsg).toBeDefined();
    expect(textMsg?.text).toContain("Kal sham ko 5 baje meeting rakhte hain");

    transcribeSpy.mockRestore();
  });

  it("3. Quoting a text message with voice (slide-to-reply with voice) should read the text aloud in voice", async () => {
    const mockQuotedMessage: QuotedMessageContext = {
      isReply: true,
      sender: "Amit",
      senderPhone: "919876543211",
      text: "Aapka parcel delivery ke liye dispatch ho gaya hai",
      mediaType: "text",
    };

    const mockWavBuffer = Buffer.from("RIFFwavheaderandpcmdata");
    const generateSpeechSpy = vi
      .spyOn(voiceBridgeService, "generateSpeech")
      .mockResolvedValue({ buffer: mockWavBuffer, mimeType: "audio/wav" });

    const sentVoices: { jid: string; buffer: Buffer; mime: string }[] = [];
    const sendVoiceFn = async (jid: string, buffer: Buffer, _k: any, mime: string) => {
      sentVoices.push({ jid, buffer, mime });
    };
    const sendMsgFn = async () => {};
    const sendMediaFn = async () => {};

    // Slide-to-reply with voice: isVoiceInput = true
    const handled = await whatsappMediaRouter.handleQuotedMediaSummary(
      "919876543211@s.whatsapp.net",
      "ye padho",
      mockQuotedMessage,
      {},
      null,
      sendMsgFn,
      sendMediaFn,
      sendVoiceFn,
      true // isVoiceInput
    );

    expect(handled).toBe(true);
    expect(generateSpeechSpy).toHaveBeenCalledWith("Aapka parcel delivery ke liye dispatch ho gaya hai");
    expect(sentVoices.length).toBe(1);
    expect(sentVoices[0].buffer).toEqual(mockWavBuffer);

    generateSpeechSpy.mockRestore();
  });

  it("4. Quoting a text message with text 'voice me padho' should read text aloud in voice", async () => {
    const mockQuotedMessage: QuotedMessageContext = {
      isReply: true,
      sender: "Sneha",
      senderPhone: "919876543212",
      text: "Friday, train ticket confirm ho chuki hai seat 42 B",
      mediaType: "text",
    };

    const mockWavBuffer = Buffer.from("RIFFwavheaderandpcmdata");
    const generateSpeechSpy = vi
      .spyOn(voiceBridgeService, "generateSpeech")
      .mockResolvedValue({ buffer: mockWavBuffer, mimeType: "audio/wav" });

    const sentVoices: { jid: string; buffer: Buffer }[] = [];
    const sendVoiceFn = async (jid: string, buffer: Buffer) => {
      sentVoices.push({ jid, buffer });
    };
    const sendMsgFn = async () => {};
    const sendMediaFn = async () => {};

    const handled = await whatsappMediaRouter.handleQuotedMediaSummary(
      "919876543212@s.whatsapp.net",
      "voice me padho",
      mockQuotedMessage,
      {},
      null,
      sendMsgFn,
      sendMediaFn,
      sendVoiceFn,
      false
    );

    expect(handled).toBe(true);
    expect(generateSpeechSpy).toHaveBeenCalledWith("Friday, train ticket confirm ho chuki hai seat 42 B");
    expect(sentVoices.length).toBe(1);

    generateSpeechSpy.mockRestore();
  });
});
