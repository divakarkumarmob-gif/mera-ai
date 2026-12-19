import { db } from "./firebaseAdmin";

export interface SemanticToolExecutionContext {
  channel: "whatsapp" | "telegram";
  senderName: string;
  senderId?: string | number;
  chatId: string | number;
  isOwner?: boolean;
  messageKey?: any;
  sendVoiceFn?: (target: string, audio: Buffer, key?: any, mimetype?: string) => Promise<any>;
  sendAudioFn?: (target: string, audio: Buffer | string, caption?: string, title?: string, artist?: string) => Promise<any>;
  sendPhotoFn?: (target: string, imageSource: string | Buffer, caption?: string, key?: any) => Promise<any>;
  sendVideoFn?: (target: string, videoSource: Buffer | string, caption?: string, key?: any) => Promise<any>;
  sendDocumentFn?: (target: string, doc: Buffer, fileName: string, caption?: string) => Promise<any>;
}

/**
 * Shared Boss-only Google Ecosystem, Maps, Expenses & System Control tool declarations.
 * Reused across WhatsApp Boss AI, SemanticIntentEngine, and Telegram Boss AI.
 */
export const BOSS_ECOSYSTEM_TOOL_DECLARATIONS: any[] = [
  {
    name: "get_google_sync_status",
    description: "Check whether Boss DK's Google Account (Gmail, Calendar, Contacts, Tasks, YouTube, Maps Places, UPI Receipts) is connected and synced.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  {
    name: "sync_google_ecosystem",
    description: "Trigger a 2-way sync across Google Calendar, Google Contacts, Google Tasks, YouTube library, and Gmail UPI/bank payment receipts so WhatsApp, Live UI, and all Google apps stay unified.",
    parameters: {
      type: "OBJECT",
      properties: {
        domains: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional domains: calendar, contacts, tasks, youtube, gmail_expenses, maps_places",
        },
      },
      required: [],
    },
  },
  {
    name: "get_google_connect_link",
    description: "Generate a one-tap Google OAuth connection URL so Boss can connect or re-link his Google Account directly from WhatsApp.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  {
    name: "disconnect_google_account",
    description: "Disconnect Boss's currently linked Google Account from Friday.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  {
    name: "cancel_meeting",
    description: "Cancel a scheduled meeting by title or ID (also deletes it from Google Calendar if synced).",
    parameters: {
      type: "OBJECT",
      properties: {
        idOrTitle: { type: "STRING", description: "Meeting title or event ID to cancel" },
      },
      required: ["idOrTitle"],
    },
  },
  {
    name: "delete_contact",
    description: "Delete a contact from Friday's contacts book and Google Contacts (if synced) by name or phone number.",
    parameters: {
      type: "OBJECT",
      properties: {
        contactNameOrPhone: { type: "STRING", description: "Contact name or phone number to delete" },
      },
      required: ["contactNameOrPhone"],
    },
  },
  {
    name: "complete_reminder",
    description: "Mark an active alarm/reminder as completed by its title or ID (also completes in Google Tasks if synced).",
    parameters: {
      type: "OBJECT",
      properties: {
        idOrTitle: { type: "STRING", description: "Reminder title or ID to mark done" },
      },
      required: ["idOrTitle"],
    },
  },
  {
    name: "summarize_inbox",
    description: "Read and summarize unread priority emails from Boss DK's Gmail inbox.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  {
    name: "send_quick_email",
    description: "Send a real email via Gmail API / SMTP to any recipient.",
    parameters: {
      type: "OBJECT",
      properties: {
        toEmail: { type: "STRING", description: "Recipient email address" },
        subject: { type: "STRING", description: "Email subject" },
        bodyText: { type: "STRING", description: "Email body text" },
      },
      required: ["toEmail", "subject", "bodyText"],
    },
  },
  {
    name: "sync_gmail_expenses_to_tracker",
    description: "Scan recent Gmail bank, UPI, GPay, Paytm, Amazon, Swiggy, or Zomato debit receipts and log them into the Expense Tracker.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  {
    name: "get_expense_summary",
    description: "Get Boss DK's monthly expense summary, total spent, and category breakdown.",
    parameters: {
      type: "OBJECT",
      properties: {
        filterMonth: { type: "STRING", description: "Optional YYYY-MM month filter (e.g. '2026-12')" },
      },
      required: [],
    },
  },
  {
    name: "get_youtube_account_library",
    description: "Fetch Boss DK's synced YouTube playlists, liked videos, and subscribed channels.",
    parameters: {
      type: "OBJECT",
      properties: {
        refresh: { type: "BOOLEAN", description: "Set true to refresh directly from YouTube API" },
      },
      required: [],
    },
  },
  {
    name: "save_google_map_place",
    description: "Save a named location (Home, Office, Coaching, Gym, etc.) to synced Google Maps places.",
    parameters: {
      type: "OBJECT",
      properties: {
        label: { type: "STRING", description: "Short place label (e.g. 'Home', 'Coaching')" },
        address: { type: "STRING", description: "Address or landmark" },
        category: { type: "STRING", description: "Optional category e.g. 'Home', 'Work', 'Study'" },
      },
      required: ["label", "address"],
    },
  },
  {
    name: "get_saved_map_places",
    description: "List all saved Google Maps places and navigation links.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  {
    name: "delete_google_map_place",
    description: "Delete a saved Google Maps place by its label or ID.",
    parameters: {
      type: "OBJECT",
      properties: {
        labelOrId: { type: "STRING", description: "Label or ID of the saved place" },
      },
      required: ["labelOrId"],
    },
  },
  {
    name: "get_maps_directions",
    description: "Get live Google Maps directions, distance, travel duration, traffic ETA, and Google Maps navigation link between two places.",
    parameters: {
      type: "OBJECT",
      properties: {
        origin: { type: "STRING", description: "Starting place or address" },
        destination: { type: "STRING", description: "Destination place or address" },
        mode: { type: "STRING", description: "driving, walking, bicycling, or transit (default driving)" },
      },
      required: ["origin", "destination"],
    },
  },
  {
    name: "search_nearby_places",
    description: "Search places on Google Maps (e.g. 'hospital near Patna', 'best cafe in Kota', 'petrol pump near me').",
    parameters: {
      type: "OBJECT",
      properties: {
        place: { type: "STRING", description: "City or area (e.g. 'Patna', 'Kota')" },
        query: { type: "STRING", description: "What to search for (e.g. 'hospital', 'cafe', 'petrol pump')" },
      },
      required: ["query"],
    },
  },
  {
    name: "list_tracked_family_devices",
    description: "List all tracked family/owner devices and their latest GPS coordinates and addresses.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  {
    name: "get_system_health_status",
    description: "Get complete Friday AI Master Control status report: WhatsApp 1/2, Telegram, Google Ecosystem Sync, Gemini Key Pool, System RAM/CPU/Uptime, and active automations.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  {
    name: "control_app_services",
    description: "Remotely control Friday's core services from Boss's WhatsApp (toggle WhatsApp 2 Baileys, switch Friday mode A/B, unpause bot, reset WhatsApp daily quotas, sync Google ecosystem, or generate daily digest).",
    parameters: {
      type: "OBJECT",
      properties: {
        action: {
          type: "STRING",
          description: "One of: baileys_on, baileys_off, mode_a, mode_b, unpause_bot, reset_quotas, sync_google, daily_digest",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "manage_daily_5pm_digest",
    description: "Control Boss DK's Daily 5 PM Pulse (day, festival, top 5 news, and old memory check-in question) on WhatsApp. Use when Boss asks '5 bje wali update abhi bhejo', 'daily 5 bje wala subah 5 bje kar do', 'daily 5pm pulse status', or 'daily 5pm update band/chalu karo'.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: {
          type: "STRING",
          description: "One of: trigger_now, status, set_time, enable, disable",
        },
        timeString: {
          type: "STRING",
          description: "Optional new IST time when action is set_time (e.g. '5:00 PM', '5:00 AM', 'subah 5 bje', 'shaam 5 bje')",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "manage_human_companion",
    description: "Control Friday's natural human-like proactive check-ins on WhatsApp and Telegram (trigger a natural check-in now, change interval minutes like every 30/45/60/90 mins, check status, or pause/resume). Use when Boss says 'har 30 min me human jaisa puchti rehna', 'abhi natural msg karo', 'human check-in status', or 'bar bar puchna band/chalu karo'.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: {
          type: "STRING",
          description: "One of: trigger_now, status, set_frequency, enable, disable",
        },
        intervalMinutes: {
          type: "NUMBER",
          description: "Optional interval in minutes (15 to 360) when action is set_frequency",
        },
        maxDailyCheckIns: {
          type: "NUMBER",
          description: "Optional daily check-in limit (1 to 30)",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "create_and_send_pdf",
    description: "Generate a clean formatted PDF document from any topic, study notes, report, code, or quoted message and send the .pdf file directly on WhatsApp or Telegram. Use when Boss says 'iska PDF bana do', 'Newton laws ka PDF bhejo', '/pdf ...', or 'Rahul ko Python notes ka PDF bhej do'.",
    parameters: {
      type: "OBJECT",
      properties: {
        topicOrContent: {
          type: "STRING",
          description: "Topic to generate notes on, or full text/notes/content to put into the PDF",
        },
        title: {
          type: "STRING",
          description: "Optional document title for the PDF header and filename",
        },
        targetContactOrPhone: {
          type: "STRING",
          description: "Optional recipient contact name or phone number on WhatsApp (omit to send in current chat)",
        },
        useAiExpansion: {
          type: "BOOLEAN",
          description: "Set false when converting exact verbatim text/quoted message without AI expansion",
        },
      },
      required: ["topicOrContent"],
    },
  },
  {
    name: "ncert_textbook_lookup",
    description: "Read and explain full-page or full-chapter content from ANY Indian NCERT textbook (Classes 1 to 12, English/Hindi/Urdu, Science, Biology, Physics, Chemistry, Maths, Social Science, etc.) using official ncert.nic.in PDFs, or send the official NCERT chapter PDF file on WhatsApp/Telegram. Use when Boss asks about any NCERT class, chapter, page number, NCERT lines, or asks for an NCERT chapter PDF.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: {
          type: "STRING",
          description: "Full natural query (e.g. 'Class 12 Biology chapter 2 page 5 par kya hai', '10th science ch 6')",
        },
        classLevel: { type: "NUMBER", description: "Class 1 to 12" },
        subject: { type: "STRING", description: "Subject e.g. Biology, Physics, Chemistry, Mathematics, Science, History" },
        chapter: { type: "NUMBER", description: "Chapter number (1..20)" },
        pageNumber: { type: "NUMBER", description: "Optional specific page number inside the chapter" },
        medium: { type: "STRING", description: "'en' (English, default), 'hi' (Hindi), or 'ur' (Urdu)" },
        sendPdf: { type: "BOOLEAN", description: "Set true to send the official NCERT chapter PDF file directly in chat" },
      },
      required: ["query"],
    },
  },
  {
    name: "chromium_live_web_research",
    description: "Autonomous Stealth Chromium live web researcher: searches Google/DuckDuckGo, opens the best authoritative website in Chromium, extracts live page text (e.g., Cricbuzz live cricket score, stock prices, live news, weather, official updates, or any real-time web topic), and returns a clean verified summary with source URL. Use whenever Boss asks for any live information from the web.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: {
          type: "STRING",
          description: "Live search topic or public https:// URL (e.g. 'India vs Australia live cricket score', 'Nifty 50 live price today', 'latest AI news today')",
        },
        takeScreenshot: {
          type: "BOOLEAN",
          description: "Optional: capture and send a screenshot of the opened live website",
        },
      },
      required: ["query"],
    },
  },
];

export class SemanticIntentEngine {
  /**
   * Complete unified list of Function Declarations for Gemini
   * that covers all Boss capabilities across WhatsApp and Telegram.
   */
  public getBossFunctionDeclarations(): any[] {
    const declarations: any[] = [
      {
        name: "search_or_play_music",
        description: "Search, stream, and send an audio preview card or lyrics for a song. ONLY invoke this when Boss explicitly asks to listen to, search, or play a specific song, artist, or music track. NEVER call this during emotional venting or regular chatting.",
        parameters: {
          type: "OBJECT",
          properties: {
            songQuery: { type: "STRING", description: "The song title, movie, artist, or music genre to search" },
          },
          required: ["songQuery"],
        },
      },
      {
        name: "play_next_song",
        description: "Play or send the next song in the active music playlist/queue.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "download_youtube_video",
        description:
          "Download the full MP4 video OR audio/music (MP3/M4A) from any YouTube, Instagram (Reels/Posts), Facebook (Reels/Videos/fb.watch), or Spotify link and send it in chat. Call this whenever Boss shares an Instagram/Facebook/YouTube video link or says 'download', 'download as video', 'download as music', 'music download', 'audio download', 'video download'.",
        parameters: {
          type: "OBJECT",
          properties: {
            queryOrUrl: {
              type: "STRING",
              description: "YouTube, Instagram, Facebook, or Spotify URL, or song/video name. Leave empty if referring to the last song or pending link.",
            },
            mode: {
              type: "STRING",
              description: "'video' for full MP4 video (default) or 'audio' for audio/music-only download.",
            },
          },
          required: [],
        },
      },
      {
        name: "generate_morning_briefing",
        description: "Generate and deliver a complete Chief-of-Staff Morning Briefing dossier with daily agenda, weather, pending inquiries, and priorities for Boss DK.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "check_unanswered_messages_dossier",
        description: "Scan all recent WhatsApp and Telegram messages to detect any unanswered inquiries from contacts and draft suggested replies.",
        parameters: {
          type: "OBJECT",
          properties: {
            thresholdHours: { type: "NUMBER", description: "Threshold in hours (default: 3)" },
          },
          required: [],
        },
      },
      {
        name: "lookup_phone_number_details",
        description: "Perform telecom intelligence, carrier/circle extraction, Truecaller OSINT lookup, contact match, and spam risk analysis on any 10-digit Indian phone number. Use whenever Boss asks 'ye number kiska hai', 'check number', 'phone details nikalo', etc.",
        parameters: {
          type: "OBJECT",
          properties: {
            phoneNumber: { type: "STRING", description: "The phone number or mobile number to investigate" },
          },
          required: ["phoneNumber"],
        },
      },
      {
        name: "set_friday_voice_tone",
        description: "Change or switch Friday's spoken voice note recording tone across WhatsApp and Telegram (e.g. 'female / ladki ki aawaz (Swara)', 'male / ladke ki aawaz (Madhur)', 'english / Indian English (Prabhat)').",
        parameters: {
          type: "OBJECT",
          properties: {
            voiceTone: { type: "STRING", enum: ["female", "male", "english"], description: "Desired voice tone: 'female' (Swara), 'male' (Madhur), or 'english' (Prabhat)" },
          },
          required: ["voiceTone"],
        },
      },
      {
        name: "switch_friday_mode",
        description: "Switch Friday's operational persona between 'mode_a' (Standard friendly assistant) and 'mode_b' (Unfiltered / highly witty / candid Boss companion).",
        parameters: {
          type: "OBJECT",
          properties: {
            mode: { type: "STRING", enum: ["mode_a", "mode_b"], description: "The desired operating mode" },
          },
          required: ["mode"],
        },
      },
      {
        name: "manage_memory_vault",
        description: "Manage Friday's permanent ChatGPT/Mem0-style Knowledge Vault: remember a personal fact/preference, list saved facts, or forget/remove a fact.",
        parameters: {
          type: "OBJECT",
          properties: {
            action: { type: "STRING", enum: ["remember", "forget", "list"], description: "Action: 'remember', 'forget', or 'list'" },
            factOrKeyword: { type: "STRING", description: "The fact text to remember, or keyword to delete" },
            category: { type: "STRING", enum: ["preference", "schedule_or_goal", "relationship", "habit", "personal_detail", "rule"], description: "Optional category" },
          },
          required: ["action"],
        },
      },
      {
        name: "add_boss_directive",
        description: "Save a strict Boss directive, training rule, or word-replacement placeholder (e.g. 'aaj se tum X ko Y bologe', 'ye strict rule follow karo: ...'). Friday will strictly obey this across all outputs.",
        parameters: {
          type: "OBJECT",
          properties: {
            ruleText: { type: "STRING", description: "The full directive / command text" },
            targetWord: { type: "STRING", description: "Optional word to replace" },
            replacementWord: { type: "STRING", description: "Optional replacement word" },
            type: { type: "STRING", enum: ["word_replacement", "behavior_rule", "strict_order"], description: "Type of directive" },
          },
          required: ["ruleText"],
        },
      },
      {
        name: "remove_boss_directive",
        description: "Remove, delete, or cancel an active Boss directive or word-replacement rule.",
        parameters: {
          type: "OBJECT",
          properties: {
            queryOrKeyword: { type: "STRING", description: "Target word, rule keyword, or 'all' to clear all rules" },
          },
          required: ["queryOrKeyword"],
        },
      },
      {
        name: "list_boss_directives",
        description: "List all currently active Boss directives, training rules, and word-replacement placeholders.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "teach_friday_lesson",
        description: "Teach Friday how to speak, react, or behave in a specific situation (like teaching a child). Friday permanently memorizes how Boss wants her to respond.",
        parameters: {
          type: "OBJECT",
          properties: {
            situationTrigger: { type: "STRING", description: "The scenario or trigger, e.g. 'Jab Boss thake hue hon'" },
            taughtReaction: { type: "STRING", description: "How Friday should behave/react, e.g. 'Bohot softly baat karna, comfort dena'" },
            idealSampleResponse: { type: "STRING", description: "Optional ideal sample sentence Friday should say" },
            category: { type: "STRING", enum: ["emotional_comfort", "relationship_advice", "social_etiquette", "task_execution", "voice_tone"], description: "Lesson category" },
          },
          required: ["situationTrigger", "taughtReaction"],
        },
      },
      {
        name: "correct_friday_behavior",
        description: "Correct Friday's behavior or mistake from a previous interaction so she learns and improves for the future.",
        parameters: {
          type: "OBJECT",
          properties: {
            correctionText: { type: "STRING", description: "What Friday did wrong and how she should improve" },
          },
          required: ["correctionText"],
        },
      },
      {
        name: "list_taught_lessons",
        description: "List all behavioral lessons, manners, and scenarios that Boss DK has taught Friday.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "save_contact",
        description: "Save a new contact (name, phone number, and optional relation) into DK's permanent contacts book.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactName: { type: "STRING", description: "Name of the contact / person" },
            phoneNumber: { type: "STRING", description: "Phone number of the contact" },
            relation: { type: "STRING", description: "Optional relation or category" },
          },
          required: ["contactName", "phoneNumber"],
        },
      },
      {
        name: "set_contact_relation",
        description: "Set or update the relationship for a contact in DK's contacts book (e.g. 'girlfriend', 'bestfriend', 'family', 'friend').",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Name or phone number of the contact" },
            relation: { type: "STRING", description: "Relationship" },
          },
          required: ["contactNameOrPhone", "relation"],
        },
      },
      {
        name: "set_number_persona",
        description: "Assign a custom talking style, tone, language, or persona to ANY specific phone number (saved or unsaved/unknown) or contact name.",
        parameters: {
          type: "OBJECT",
          properties: {
            targetPhoneOrName: { type: "STRING", description: "Phone number or saved contact name" },
            personaInstruction: { type: "STRING", description: "How Friday should talk/behave on this number" },
            toneLabel: { type: "STRING", description: "Optional short tone label" },
          },
          required: ["targetPhoneOrName", "personaInstruction"],
        },
      },
      {
        name: "remove_number_persona",
        description: "Remove/reset a custom persona for a phone number or contact (or 'all').",
        parameters: {
          type: "OBJECT",
          properties: {
            targetPhoneOrName: { type: "STRING", description: "Phone number, contact name, or 'all'" },
          },
          required: ["targetPhoneOrName"],
        },
      },
      {
        name: "list_number_personas",
        description: "List all numbers and contacts with active Boss-assigned custom personas.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "send_whatsapp_message",
        description: "Send a WhatsApp message immediately to any contact or phone number from DK's contacts book.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Name of contact or phone number" },
            messageText: { type: "STRING", description: "The message text to send" },
            channel: { type: "STRING", description: "Optional channel: 'whatsapp2' (default), 'whatsapp1', or 'auto'" },
          },
          required: ["contactNameOrPhone", "messageText"],
        },
      },
      {
        name: "create_automated_cron_task",
        description: "Schedule or create ANY recurring automated daily or timed cron task for Boss DK (including arbitrary multi-step instructions like weather + news + petrol rate + messages). Use 'ai_workflow' for ANY custom multi-step routine Boss invents on WhatsApp/Telegram!",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "Title of task" },
            timeString: { type: "STRING", description: "Target time, e.g. '06:00 PM', '05:00 AM'" },
            frequency: { type: "STRING", description: "Frequency ('daily', 'weekdays', 'weekends', etc.)" },
            actionType: { type: "STRING", enum: ["ai_workflow", "morning_5am_brief", "weather_update", "news_briefing", "custom_prompt"], description: "Use 'ai_workflow' for any multi-tool or custom dynamic routine, 'morning_5am_brief' for the 5 AM digest, or simple presets." },
            city: { type: "STRING", description: "Optional city" },
            messageBody: { type: "STRING", description: "For 'ai_workflow', write the FULL step-by-step instruction prompt (e.g. 'Fetch Patna weather, top 5 news, petrol rate, and unread WhatsApp summary')." },
          },
          required: ["title", "timeString", "actionType"],
        },
      },
      {
        name: "schedule_contact_message",
        description: "Schedule a WhatsApp message to be sent to a contact or phone number at a specific time.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Name of contact or phone number" },
            messageBody: { type: "STRING", description: "The message body to deliver" },
            timeString: { type: "STRING", description: "When to deliver, e.g. '5:00 PM', 'tomorrow 9:00 AM'" },
            frequency: { type: "STRING", description: "Optional frequency ('once' or 'daily')" },
          },
          required: ["contactNameOrPhone", "messageBody", "timeString"],
        },
      },
      {
        name: "list_scheduled_automations",
        description: "List all active recurring cron routines and pending scheduled messages.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "cancel_scheduled_automation",
        description: "Cancel or remove an active scheduled cron routine or scheduled contact message by ID or search keyword.",
        parameters: {
          type: "OBJECT",
          properties: {
            idOrQuery: { type: "STRING", description: "ID or search keyword of the task to cancel" },
          },
          required: ["idOrQuery"],
        },
      },
      {
        name: "search_web",
        description: "Fast grounded Google Search with real-time facts and clickable source citations. Prefer this FIRST over 'human_browser_action' for latest prices, coding docs, facts, or web answers unless Boss explicitly asks to open Chrome/screenshot/browse a specific page.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Search query" },
          },
          required: ["query"],
        },
      },
      {
        name: "get_weather",
        description: "Get current live weather information for any city.",
        parameters: {
          type: "OBJECT",
          properties: {
            city: { type: "STRING", description: "City name e.g. Patna, Delhi, Mumbai" },
          },
          required: ["city"],
        },
      },
      {
        name: "set_reminder_or_alarm",
        description: "Set a reminder, notification, or alarm for Boss DK at a specific time or relative duration (e.g. '12 bje khane ko yaad dila dena', '9 bje call karna hai yaad dilana', 'kal subah 7 baje reminder do', 'remind me in 20 mins to take medicine').",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "What to remind Boss about (e.g. 'Khana khana hai', 'Meeting join karni hai', 'Medicine lena')" },
            timeString: { type: "STRING", description: "Target time (e.g. '12:00 PM', '09:00 AM', 'kal subah 7:00 AM', 'in 30 mins')" },
            durationMinutes: { type: "NUMBER", description: "Optional minutes from now" },
          },
          required: ["title", "timeString"],
        },
      },
      {
        name: "trigger_or_schedule_voice_call",
        description: "Trigger an immediate voice call or schedule a wake-up / reminder call to Boss DK's phone (e.g. 'kal subah call karna', '9 bje call karna', 'abhi call karo', 'call me in 10 mins').",
        parameters: {
          type: "OBJECT",
          properties: {
            timeString: { type: "STRING", description: "When to call Boss (e.g. 'now', 'kal subah 7:00 AM', '09:00 AM', 'in 15 mins')" },
            reason: { type: "STRING", description: "Reason or topic for the call (e.g. 'Morning wake-up call', 'Study reminder')" },
          },
          required: ["timeString"],
        },
      },
      {
        name: "generate_ai_photo",
        description: "Generate and send an AI generated 4K photo or artwork based on Boss's prompt.",
        parameters: {
          type: "OBJECT",
          properties: {
            prompt: { type: "STRING", description: "Image generation prompt" },
            aspectRatio: { type: "STRING", description: "Aspect ratio ('1:1', '16:9', '9:16')" },
          },
          required: ["prompt"],
        },
      },
      {
        name: "lookup_contact_dp",
        description: "Safely fetch the Profile Picture (DP) photo URL of any WhatsApp contact or phone number.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Name of the contact or 10-digit mobile number" }
          },
          required: ["contactNameOrPhone"]
        }
      },
      {
        name: "lookup_contact_about_status",
        description: "Fetch the text About / Bio status of a contact or phone number.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Name of the contact or mobile number" }
          },
          required: ["contactNameOrPhone"]
        }
      },
      {
        name: "get_recent_whatsapp_statuses",
        description: "View recent 24-hour WhatsApp status stories (photos, videos, captions) posted by contacts.",
        parameters: {
          type: "OBJECT",
          properties: {
            filterContactOrPhone: { type: "STRING", description: "Optional name or phone number to filter status stories by" },
            limit: { type: "NUMBER", description: "Max number of status stories to retrieve (default: 10)" }
          },
          required: []
        }
      },
      {
        name: "get_whatsapp_session_ban_health",
        description: "Check live WhatsApp session health, account ban risk score percentage, connection stability, warm-up status, and anti-ban firewall telemetry. Use when Boss asks about WhatsApp health, ban risk, session safety, or 'whatsapp ban health kaisa hai'.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: []
        }
      },
      {
        name: "human_browser_action",
        description: "Control Friday's custom human-like Chrome browser to browse any website, search Google, inspect Amazon/Flipkart products, read online articles, or take full-page screenshots. Use when Boss says 'Amazon par ye search karo', 'Google par search karke dekho', 'is website ko browse karke batao', 'screenshot bhejo web page ka'.",
        parameters: {
          type: "OBJECT",
          properties: {
            action: {
              type: "STRING",
              enum: ["browse", "google_search", "live_research", "ecommerce_lookup", "screenshot"],
              description: "Action: 'browse' (open any URL), 'google_search' (search Google), 'live_research' (search + open top website in Chromium & summarize live facts), 'ecommerce_lookup' (search Amazon/Flipkart), 'screenshot' (capture page image)"
            },
            urlOrQuery: {
              type: "STRING",
              description: "The website URL or search keywords (e.g. 'https://example.com', 'boAt earbuds on Amazon', 'latest tech news')"
            },
            takeScreenshot: {
              type: "BOOLEAN",
              description: "Whether to capture and send a visual screenshot photo to Boss DK"
            }
          },
          required: ["action", "urlOrQuery"]
        }
      },
      {
        name: "check_contact_online_status",
        description: "Check if a contact is currently online, typing, or get their last known presence timestamp.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Name of contact or phone number" }
          },
          required: ["contactNameOrPhone"]
        }
      },
      {
        name: "forward_contact_media_or_messages",
        description: "Forward a contact's received photo, video, PDF document, voice note, DP, status story, or recent chat messages directly to Boss's WhatsApp and/or Telegram.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Name of the contact or phone number" },
            mediaType: { type: "STRING", enum: ["any", "photo", "video", "document", "voice", "status", "dp"], description: "Type of media to forward" }
          },
          required: ["contactNameOrPhone"]
        }
      },
      {
        name: "set_contact_message_quota",
        description: "Set a custom daily message limit or unlimited messages for a specific contact or phone number. Use when Boss says 'iss number/contact ke liye unlimited kar do', 'Rahul ke liye limit 20 kar do', 'iss no ka 10 msg limit hata do', etc. Limits auto-reset daily at 12:00 AM IST midnight.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Name of the contact or phone number" },
            dailyLimit: { type: "STRING", description: "Daily limit number (e.g. '20', '50') or '-1' / 'unlimited' to remove limits entirely" }
          },
          required: ["contactNameOrPhone", "dailyLimit"]
        }
      },
      {
        name: "set_global_message_quota",
        description: "Set a global daily message quota for all contacts, saved/known contacts, or unsaved/unknown senders. Use when Boss says 'unknown logo ke liye limit 5 kar do', 'saved contacts ke liye limit 50 kar do', 'sabke liye limit unlimited kar do', etc.",
        parameters: {
          type: "OBJECT",
          properties: {
            scope: { type: "STRING", enum: ["all", "known_contacts", "unknown_contacts"], description: "Scope of policy: 'all', 'known_contacts', or 'unknown_contacts'" },
            dailyLimit: { type: "STRING", description: "Daily limit number (e.g. '10', '30') or '-1' / 'unlimited'" }
          },
          required: ["scope", "dailyLimit"]
        }
      },
      {
        name: "get_message_quotas_status",
        description: "Check active daily message quotas, today's usage counters, remaining allowed messages, and custom contact overrides. Resets automatically at 12:00 AM IST.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Optional contact name or phone number to check specific status, or omit for overall system report" }
          },
          required: []
        }
      },
      {
        name: "reset_daily_message_counters",
        description: "Manually reset today's message counter back to 0 for a specific contact or for everyone.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Contact name, phone number, or 'all' to reset everyone's count today" }
          },
          required: []
        }
      },
      {
        name: "instagram_search_user",
        description: "Search for real Instagram users or profiles by name or query. Use when Boss says 'Instagram par ye ID search karo', 'Instagram pe ye user dhundo'.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Username or search query to find on Instagram" }
          },
          required: ["query"]
        }
      },
      {
        name: "instagram_get_user_info",
        description: "Fetch live profile details, bio, follower count, following count, total posts, and recent posts of an Instagram user. Use when Boss says 'Instagram ID ki detail nikalo', 'Instagram profile check karo', 'bio dekho'.",
        parameters: {
          type: "OBJECT",
          properties: {
            username: { type: "STRING", description: "Instagram username e.g. 'divakar_kumar' or '@username'" }
          },
          required: ["username"]
        }
      },
      {
        name: "instagram_send_dm",
        description: "Send an Instagram Direct Message (DM) to any user or handle. Use when Boss says 'Instagram par isko DM karo / message bhejo'.",
        parameters: {
          type: "OBJECT",
          properties: {
            recipient: { type: "STRING", description: "Instagram username or recipient ID" },
            message: { type: "STRING", description: "Message text to send" }
          },
          required: ["recipient", "message"]
        }
      },
      {
        name: "instagram_follow_user",
        description: "Follow an Instagram user or account. Use when Boss says 'Instagram par isko follow karo'.",
        parameters: {
          type: "OBJECT",
          properties: {
            username: { type: "STRING", description: "Instagram username to follow" }
          },
          required: ["username"]
        }
      },
      {
        name: "instagram_unfollow_user",
        description: "Unfollow an Instagram user or account. Use when Boss says 'Instagram par isko unfollow karo'.",
        parameters: {
          type: "OBJECT",
          properties: {
            username: { type: "STRING", description: "Instagram username to unfollow" }
          },
          required: ["username"]
        }
      },
      {
        name: "instagram_like_post",
        description: "Like an Instagram post or Reel using its media ID or URL. Use when Boss says 'Instagram par is post ko like karo'.",
        parameters: {
          type: "OBJECT",
          properties: {
            mediaId: { type: "STRING", description: "Media ID or post ID of the Instagram post" }
          },
          required: ["mediaId"]
        }
      },
      {
        name: "instagram_comment_post",
        description: "Post a comment on an Instagram post or Reel. Use when Boss says 'Instagram post par ye comment likho'.",
        parameters: {
          type: "OBJECT",
          properties: {
            mediaId: { type: "STRING", description: "Media ID of the Instagram post" },
            commentText: { type: "STRING", description: "Comment text to post" }
          },
          required: ["mediaId", "commentText"]
        }
      },
      {
        name: "instagram_view_user_feed",
        description: "Inspect and list recent posts, reels, likes, and captions from an Instagram account feed. Use when Boss says 'Instagram par iske recent posts/reels dekho'.",
        parameters: {
          type: "OBJECT",
          properties: {
            username: { type: "STRING", description: "Instagram username to view feed" },
            maxPosts: { type: "NUMBER", description: "Number of recent posts to inspect (default: 6)" }
          },
          required: ["username"]
        }
      },
      {
        name: "get_device_location",
        description: "Get real-time live GPS device location of Boss DK ('boss location', 'meri location', 'current location', 'main kahan hoon') or any registered family member ('bhai kahan hai', 'papa kahan hain'). Returns exact address, Google Maps link, coordinates, battery level, and last updated time.",
        parameters: {
          type: "OBJECT",
          properties: {
            personNameOrLabel: {
              type: "STRING",
              description: "Target person or device name e.g. 'boss', 'bhai', 'papa', 'mummy'. Defaults to 'boss' for Boss's own location."
            }
          },
          required: []
        }
      },
      {
        name: "get_current_time",
        description: "Get the accurate real-time internet-synced current time, date, day of week, and year for IST (India) or any requested city/timezone. ALWAYS call this tool when Boss asks 'abhi time kya hua', 'kya baj rahe hain', 'aaj kaun sa din hai', 'date kya hai', 'tarikh kya hai', or time in another city.",
        parameters: {
          type: "OBJECT",
          properties: {
            timezoneOrCity: {
              type: "STRING",
              description: "Optional city or IANA timezone (defaults to 'Asia/Kolkata' for IST)"
            }
          },
          required: []
        }
      },
      {
        name: "get_upcoming_festivals_and_holidays",
        description: "Get accurate dates, countdown, and details for Indian festivals and holidays (Diwali, Holi, Chhath Puja, Raksha Bandhan, Eid-ul-Fitr, Eid-ul-Adha, Navratri, Dussehra, Maha Shivratri, Krishna Janmashtami, Ganesh Chaturthi, Christmas, Republic Day, Independence Day). Use when Boss asks 'Diwali kab hai?', 'Holi kab hai?', 'Chhath puja kab hai?', 'agla tyohar kab hai', 'upcoming holidays', 'aaj koi tyohar hai'.",
        parameters: {
          type: "OBJECT",
          properties: {
            festivalQuery: {
              type: "STRING",
              description: "Specific festival or holiday name (e.g. 'diwali', 'holi', 'chhath', 'rakhi', 'eid', 'navratri', 'dussehra') or omit for upcoming list"
            },
            year: {
              type: "NUMBER",
              description: "Target year (defaults to current year e.g. 2026)"
            }
          },
          required: []
        }
      },
      {
        name: "get_news",
        description: "Fetch live news headlines or hyperlocal Public App news, and save/change/clear default news locations (e.g. 'Patna, Gaya aur Ranchi ki news do' saves default locations; 'saved location hata do' resets). Every item includes a source stamp.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Topic, keywords, or multi-location query e.g. 'Patna, Gaya', 'Bihar', 'technology', 'sports'" },
            category: { type: "STRING", description: "Category e.g. top, national, sports, business, tech" },
            count: { type: "NUMBER", description: "Number of news items to fetch (default: 10)" },
            engine: { type: "STRING", description: "Optional engine: 'auto', 'public_app', 'hybrid', 'google', 'newsdata', 'newsapi'" }
          },
          required: []
        }
      },
      {
        name: "get_public_app_utility",
        description: "Get live Public App district utilities with Source Stamp: Petrol/Diesel/CNG/LPG rates, Gold/Silver rates, Mandi commodity prices, Panchang, Hindi Rashifal, Electricity outage updates, District Jobs, or Govt Schemes.",
        parameters: {
          type: "OBJECT",
          properties: {
            utilityType: { type: "STRING", description: "'fuel', 'gold_silver', 'mandi', 'panchang', 'rashifal', 'electricity', 'jobs', 'schemes'" },
            locationOrQuery: { type: "STRING", description: "District/city/state (e.g. 'Patna', 'Bihar') or zodiac sign for rashifal" },
            subType: { type: "STRING", description: "Optional subtype: 'petrol'/'diesel', 'gold'/'silver', or mandi item name" }
          },
          required: ["utilityType"]
        }
      },
      {
        name: "get_morning_brief",
        description: "Generate Friday's arranged Morning Brief (Time, Date, Day, Weather, Top 5 News, Education News, Today's & Next Festival, Motivation).",
        parameters: {
          type: "OBJECT",
          properties: {
            city: { type: "STRING", description: "Optional city name (defaults to saved news location or Patna)" }
          },
          required: []
        }
      },
      {
        name: "get_neet_nta_updates",
        description: "Check or sync official NTA NEET (https://neet.nta.nic.in/) latest news, public notices, admit cards, answer keys, results, and candidate activity links, and push new updates to WhatsApp & Telegram.",
        parameters: {
          type: "OBJECT",
          properties: {
            action: { type: "STRING", description: "'latest' (default: show current official updates), 'sync_now' (check & notify new updates on WA/TG), 'pause', 'resume', or 'status'" },
            limit: { type: "NUMBER", description: "Max items to return (default 8)" }
          },
          required: []
        }
      },
      {
        name: "save_custom_workflow",
        description: "Create or update a reusable custom multi-step workflow / command / routine directly from WhatsApp or Telegram without editing code (e.g. 'jab main market check bolu to petrol, gold aur mandi bhav dikhana' or 'har roz sham 7 baje X, Y, Z bhejna').",
        parameters: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING", description: "Short name of the workflow (e.g. 'market check', 'night digest')" },
            instructionPrompt: { type: "STRING", description: "Full natural-language steps for Friday to execute using its live tools" },
            triggerPhrases: { type: "ARRAY", items: { type: "STRING" }, description: "Phrases Boss can say to trigger this workflow" },
            scheduleTime: { type: "STRING", description: "Optional recurring IST schedule time (e.g. '07:00 PM', '05:00 AM')" },
            frequency: { type: "STRING", description: "Optional frequency ('daily', 'weekdays', etc.)" }
          },
          required: ["name", "instructionPrompt"]
        }
      },
      {
        name: "run_dynamic_workflow",
        description: "Execute a saved custom workflow by name/trigger OR run any multi-step Boss instruction on the fly using Friday's full toolset.",
        parameters: {
          type: "OBJECT",
          properties: {
            workflowNameOrInstruction: { type: "STRING", description: "Saved workflow name/trigger OR full instruction prompt to run right now" }
          },
          required: ["workflowNameOrInstruction"]
        }
      },
      {
        name: "list_custom_workflows",
        description: "List all custom workflows/macros Boss has created from WhatsApp or Telegram.",
        parameters: { type: "OBJECT", properties: {}, required: [] }
      },
      {
        name: "delete_custom_workflow",
        description: "Delete a saved custom workflow by name or ID.",
        parameters: {
          type: "OBJECT",
          properties: {
            nameOrId: { type: "STRING", description: "Workflow name or ID to remove" }
          },
          required: ["nameOrId"]
        }
      },
      {
        name: "submit_self_code_upgrade",
        description: "ONLY when Boss explicitly asks to modify Friday's own source code, UI, API, or create a brand-new hardcoded integration in the repository. Submits the request to Friday's autonomous CodeAgent for analysis, plan approval via WhatsApp/Telegram ('yes'/'ok'), and PR/commit.",
        parameters: {
          type: "OBJECT",
          properties: {
            instruction: { type: "STRING", description: "Exact coding/feature instruction to analyze and implement in the codebase" }
          },
          required: ["instruction"]
        }
      },
      {
        name: "get_cricket_scores",
        description: "Get real-time live cricket scores, commentary, scorecards, upcoming match series, or IPL / World Cup updates. Use whenever asked 'cricket score', 'India match score', 'IPL score', 'live score batao'.",
        parameters: {
          type: "OBJECT",
          properties: {
            teamOrQuery: { type: "STRING", description: "Team name, match, tournament or query (e.g. 'India', 'CSK', 'live', 'upcoming')" }
          },
          required: []
        }
      },
      {
        name: "search_rail_pnr_status",
        description: "Check Indian Railways live train running status, current delay, next station, or 10-digit PNR status using RailRadar and IRCTC. Use when asked 'train status', 'train 12301 live', 'PNR status', 'train delay'.",
        parameters: {
          type: "OBJECT",
          properties: {
            pnrOrTrain: { type: "STRING", description: "5-digit train number (e.g. '12301') or 10-digit PNR number" }
          },
          required: ["pnrOrTrain"]
        }
      },
      {
        name: "scan_website_security",
        description: "Scan a website/URL for vulnerabilities, phishing risk, security headers, SSL and exposed paths. Use when Boss says 'link scan karo', 'website security check karo', 'ye link safe hai kya', 'scan url'.",
        parameters: {
          type: "OBJECT",
          properties: {
            urlOrDomain: { type: "STRING", description: "URL or domain to scan" },
            scanMode: { type: "STRING", description: "'deep', 'audit', or 'link' (default: 'deep')" }
          },
          required: ["urlOrDomain"]
        }
      },
      {
        name: "analyze_youtube_video",
        description: "Analyze a YouTube video URL/ID to extract summary, chapters, or answer a specific question.",
        parameters: {
          type: "OBJECT",
          properties: {
            videoUrl: { type: "STRING", description: "YouTube video URL or video ID" },
            question: { type: "STRING", description: "Optional specific question about the video" }
          },
          required: ["videoUrl"]
        }
      },
      {
        name: "save_daily_update",
        description: "Save or log Boss's daily update/journal note for today.",
        parameters: {
          type: "OBJECT",
          properties: {
            updateText: { type: "STRING", description: "Daily update content to save" }
          },
          required: ["updateText"]
        }
      },
      {
        name: "get_daily_update",
        description: "Retrieve Boss's saved daily update for today, yesterday, or a specific date.",
        parameters: {
          type: "OBJECT",
          properties: {
            dateWord: { type: "STRING", description: "Date keyword e.g. 'today', 'aaj', 'kal', 'yesterday', or YYYY-MM-DD" }
          },
          required: []
        }
      },
      {
        name: "get_routine",
        description: "Get Boss's saved weekly/daily timetable or schedule routine.",
        parameters: {
          type: "OBJECT",
          properties: {
            dayQuery: { type: "STRING", description: "Optional day name e.g. 'Monday', 'aaj'" }
          },
          required: []
        }
      },
      {
        name: "get_whatsapp_messages",
        description: "Fetch recent WhatsApp messages or conversation history with a contact or across chats.",
        parameters: {
          type: "OBJECT",
          properties: {
            contactNameOrPhone: { type: "STRING", description: "Optional contact name or phone number; omit or 'all' for overall recent messages" },
            limit: { type: "NUMBER", description: "Max messages to return (default: 15)" }
          },
          required: []
        }
      },
      {
        name: "schedule_meeting",
        description: "Schedule a meeting or calendar event for Boss DK with automatic pre-meeting alert and cross-channel sync (Live, WhatsApp, Telegram).",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "Title or topic of the meeting (e.g. 'Client call', 'Team standup')" },
            timeString: { type: "STRING", description: "Time of meeting e.g. '5:00 PM', 'kal subah 10 bje', 'in 1 hour'" },
            durationMinutes: { type: "NUMBER", description: "Duration in minutes (default 30)" },
            locationOrLink: { type: "STRING", description: "Optional Google Meet link or venue" }
          },
          required: ["title", "timeString"]
        }
      },
      {
        name: "get_upcoming_meetings",
        description: "Check Boss DK's upcoming scheduled meetings across Live Voice, WhatsApp, and Telegram.",
        parameters: { type: "OBJECT", properties: {}, required: [] }
      },
      {
        name: "get_reminders",
        description: "Check Boss DK's active/pending alarms and reminders scheduled across Live Voice, WhatsApp, and Telegram.",
        parameters: { type: "OBJECT", properties: {}, required: [] }
      },
      {
        name: "get_entity_dossier",
        description: "Get a smart context dossier card for any person, friend, contact, or project (combining contact relation, saved facts, knowledge graph links, upcoming meetings, and recent cross-channel mentions). Use when Boss asks 'Rahul ke baare me batao', 'Amit kaun hai', or 'project X ka summary do'.",
        parameters: {
          type: "OBJECT",
          properties: {
            entityName: { type: "STRING", description: "Person or project name (e.g. 'Rahul', 'Mera-AI')" }
          },
          required: ["entityName"]
        }
      },
      ...BOSS_ECOSYSTEM_TOOL_DECLARATIONS,
    ];

    // Deduplicate by function name to protect against Gemini API 400 "Duplicate function declaration found" errors
    const seen = new Set<string>();
    return declarations.filter((fn: any) => {
      if (!fn?.name || seen.has(fn.name)) return false;
      seen.add(fn.name);
      return true;
    });
  }

  /**
   * Unified Tool Dispatcher across WhatsApp and Telegram.
   */
  public async executeTool(
    toolName: string,
    args: any,
    ctx: SemanticToolExecutionContext
  ): Promise<any> {
    try {
      if (toolName === "search_or_play_music") {
        const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
        const isTelegramUrlFirst = ctx.channel === "telegram" && Boolean(ctx.sendAudioFn);
        const songRes = await whatsappFeatureEngine.searchMusicWithLyrics(
          args.songQuery,
          ctx.senderName,
          String(ctx.chatId),
          { skipBufferDownload: isTelegramUrlFirst }
        );
        let audioSent = false;

        if (ctx.sendAudioFn) {
          const caption = `🎵 *${songRes.trackTitle}* — _${songRes.artistName}_`;
          // 1. Try direct URL first on Telegram (zero server RAM/disk download!)
          if (songRes.previewAudioUrl) {
            try {
              const urlRes = await ctx.sendAudioFn(
                String(ctx.chatId),
                songRes.previewAudioUrl,
                songRes.trackTitle,
                caption,
                songRes.artistName
              );
              audioSent = urlRes?.success !== false;
            } catch {}
          }
          // 2. Fallback to Buffer only if direct URL failed
          if (!audioSent) {
            let buf = songRes.audioBuffer || null;
            if (!buf && songRes.previewAudioUrl) {
              try {
                const r = await fetch(songRes.previewAudioUrl, { signal: AbortSignal.timeout(12000) });
                if (r.ok) buf = Buffer.from(await r.arrayBuffer());
              } catch {}
            }
            if (buf) {
              try {
                const bufRes = await ctx.sendAudioFn(
                  String(ctx.chatId),
                  buf,
                  songRes.trackTitle,
                  caption,
                  songRes.artistName
                );
                audioSent = bufRes?.success !== false;
              } catch (aErr) {
                console.warn("[SemanticIntentEngine] Failed to send song buffer via sendAudioFn:", aErr);
              }
            }
          }
        } else if (songRes.audioBuffer && ctx.sendVoiceFn) {
          try {
            const sendRes = await ctx.sendVoiceFn(String(ctx.chatId), songRes.audioBuffer, ctx.messageKey, "audio/mp4");
            audioSent = sendRes?.success !== false;
          } catch (vErr) {
            console.warn("[SemanticIntentEngine] Failed to send song audio:", vErr);
          }
        }

        return {
          success: true,
          audioSent,
          trackTitle: songRes.trackTitle,
          artist: songRes.artistName,
          ytUrl: songRes.ytUrl,
          spotifyUrl: songRes.spotifyUrl,
          card: songRes.replyText,
          message: audioSent
            ? `Audio for "${songRes.trackTitle}" ALREADY SENT! Also share YouTube (${songRes.ytUrl}) and Spotify (${songRes.spotifyUrl}) links and tell Boss they can reply "download" for full MP4 video.`
            : `Audio file nahi mil saka; Boss ko "${songRes.trackTitle}" ka YouTube (${songRes.ytUrl}) aur Spotify (${songRes.spotifyUrl}) link bhej dein (reply "download" for full video).`,
        };
      }

      if (toolName === "download_youtube_video") {
        const { downloadAudioBuffer, downloadVideoBuffer } = await import("./videoDownloadService");
        const mode = String(args?.mode || "").toLowerCase() === "audio" ? "audio" : "video";
        if (mode === "audio") {
          const audRes = await downloadAudioBuffer(String(args?.queryOrUrl || ""), {
            chatId: String(ctx.chatId),
          });
          if (audRes.success && audRes.audioBuffer) {
            if (ctx.sendAudioFn) {
              await ctx.sendAudioFn(
                String(ctx.chatId),
                audRes.audioBuffer,
                audRes.title || "YouTube Audio",
                audRes.message,
                audRes.artist
              );
            } else if (ctx.sendVoiceFn) {
              await ctx.sendVoiceFn(String(ctx.chatId), audRes.audioBuffer, ctx.messageKey, audRes.mimeType || "audio/mp4");
            }
            return {
              success: true,
              audioSent: true,
              title: audRes.title,
              ytUrl: audRes.youtubeUrl,
              fileSizeMB: audRes.fileSizeMB,
              message: audRes.message,
            };
          }
          return { success: false, audioSent: false, error: audRes.message, message: audRes.message };
        }
        const dlRes = await downloadVideoBuffer(String(args?.queryOrUrl || ""), {
          chatId: String(ctx.chatId),
        });
        if (dlRes.success && dlRes.videoBuffer && ctx.sendVideoFn) {
          const caption = `🎬 *${dlRes.title || "Video"}*${dlRes.artist ? ` — ${dlRes.artist}` : ""} (${dlRes.fileSizeMB} MB)`;
          await ctx.sendVideoFn(String(ctx.chatId), dlRes.videoBuffer, caption, ctx.messageKey);
          return {
            success: true,
            videoSent: true,
            title: dlRes.title,
            ytUrl: dlRes.youtubeUrl,
            spotifyUrl: dlRes.spotifyUrl,
            fileSizeMB: dlRes.fileSizeMB,
            message: dlRes.message,
          };
        }
        return {
          success: false,
          videoSent: false,
          error: dlRes.message,
          message: dlRes.message,
        };
      }

      if (toolName === "play_next_song") {
        const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
        const nextRes = await whatsappFeatureEngine.handleNextSongInPlaylist(String(ctx.chatId), ctx.senderName);
        if (nextRes.handled && nextRes.replyText) {
          if (nextRes.audioBuffer && ctx.sendAudioFn) {
            await ctx.sendAudioFn(
              String(ctx.chatId),
              nextRes.audioBuffer,
              nextRes.replyText,
              nextRes.currentSong?.title,
              nextRes.currentSong?.artist
            ).catch(() => {});
          } else if (nextRes.audioBuffer && ctx.sendVoiceFn) {
            try {
              await ctx.sendVoiceFn(String(ctx.chatId), nextRes.audioBuffer, ctx.messageKey, "audio/mp4");
            } catch {}
          }
          return { success: true, message: nextRes.replyText };
        }
        return { success: false, message: "Playlist me agla gaana nahi mila." };
      }

      if (toolName === "generate_morning_briefing") {
        const { proactiveExecutiveService } = await import("./proactiveExecutiveService");
        const briefing = await proactiveExecutiveService.generateChiefOfStaffMorningBriefing();
        return { success: true, briefing, message: briefing };
      }

      if (toolName === "check_unanswered_messages_dossier") {
        const { proactiveExecutiveService } = await import("./proactiveExecutiveService");
        const res = await proactiveExecutiveService.checkPendingUnansweredMessages(args.thresholdHours || 3);
        return { success: true, summary: res.formattedSummary, message: res.formattedSummary };
      }

      if (toolName === "lookup_phone_number_details") {
        const { phoneIntelligenceService } = await import("./phoneIntelligenceService");
        const report = await phoneIntelligenceService.lookup(args.phoneNumber);
        const card = phoneIntelligenceService.formatReportMarkdown(report, ctx.channel === "telegram" ? "telegram" : "whatsapp");
        return {
          success: true,
          report,
          formattedCard: card,
          message: card,
        };
      }

      if (toolName === "set_friday_voice_tone") {
        const { voiceBridgeService } = await import("./voiceBridgeService");
        const res = await voiceBridgeService.setBossGlobalVoice(args.voiceTone);
        return {
          success: true,
          voice: res.voice,
          voiceName: res.voiceName,
          message: `Boss, Friday ki voice tone aawaz ko successfully "${res.voiceName}" par update kar diya gaya hai! ✨`,
        };
      }

      if (toolName === "switch_friday_mode") {
        const { fridayModeService } = await import("./fridayModeService");
        const res = await fridayModeService.setMode(args.mode || "mode_b");
        return { success: true, message: res.message };
      }

      if (toolName === "manage_memory_vault") {
        const { unifiedMemoryService } = await import("./unifiedMemoryService");
        if (args.action === "list") {
          const facts = await unifiedMemoryService.listAllFacts();
          const md = unifiedMemoryService.formatFactsListMarkdown(facts);
          return { success: true, facts, message: md };
        } else if (args.action === "remember" && args.factOrKeyword) {
          const res = await unifiedMemoryService.addAtomicFact(args.factOrKeyword, args.category || "personal_detail", ctx.channel);
          return { success: true, message: res.confirmationMessage };
        } else if (args.action === "forget" && args.factOrKeyword) {
          const res = await unifiedMemoryService.removeAtomicFact(args.factOrKeyword);
          return { success: true, message: res.message };
        }
      }

      if (toolName === "add_boss_directive") {
        const { bossDirectivesService } = await import("./bossDirectivesService");
        const directive = await bossDirectivesService.addDirective(args.ruleText, {
          targetWord: args.targetWord,
          replacementWord: args.replacementWord,
          type: args.type,
        });
        return {
          success: true,
          directive,
          message: directive.targetWord && directive.replacementWord
            ? `Strict word rule saved: "${directive.targetWord}" ➔ "${directive.replacementWord}". Friday will follow this strictly across all channels.`
            : `Strict directive saved: "${directive.rule}".`,
        };
      }

      if (toolName === "remove_boss_directive") {
        const { bossDirectivesService } = await import("./bossDirectivesService");
        const res = await bossDirectivesService.removeDirective(args.queryOrKeyword);
        return { success: true, message: res.message };
      }

      if (toolName === "list_boss_directives") {
        const { bossDirectivesService } = await import("./bossDirectivesService");
        const active = await bossDirectivesService.getActiveDirectives();
        if (active.length === 0) {
          return { success: true, message: "Boss, abhi koi custom directive active nahi hai." };
        }
        const listStr = active.map((d, i) => d.targetWord && d.replacementWord ? `*${i+1}.* "${d.targetWord}" ➔ "${d.replacementWord}"` : `*${i+1}.* ${d.rule}`).join("\n");
        return { success: true, message: `📋 *Active Boss Directives:*\n\n${listStr}` };
      }

      if (toolName === "teach_friday_lesson") {
        const { fridayChildTrainingService } = await import("./fridayChildTrainingService");
        const lesson = await fridayChildTrainingService.teachLesson(args.situationTrigger, args.taughtReaction, {
          idealSampleResponse: args.idealSampleResponse,
          category: args.category,
        });
        return {
          success: true,
          lesson,
          message: `Haan Boss! Maine ye sikh liya hai: Jab "${lesson.situationTrigger}", tab main karungi: "${lesson.taughtReaction}". 🫡❤️`,
        };
      }

      if (toolName === "correct_friday_behavior") {
        const { fridayChildTrainingService } = await import("./fridayChildTrainingService");
        const res = await fridayChildTrainingService.correctPreviousMistake(args.correctionText);
        return { success: true, message: res.message };
      }

      if (toolName === "list_taught_lessons") {
        const { fridayChildTrainingService } = await import("./fridayChildTrainingService");
        const lessons = await fridayChildTrainingService.getAllLessons();
        if (lessons.length === 0) {
          return { success: true, message: "Boss, abhi tak koi behavioral lesson save nahi hua hai." };
        }
        const listStr = lessons.map((l, i) => `*${i+1}. Jab:* "${l.situationTrigger}"\n   👉 *Taught:* "${l.taughtReaction}"`).join("\n\n");
        return { success: true, message: `🎓 *Friday's Learned Lessons:*\n\n${listStr}` };
      }

      if (toolName === "save_contact") {
        const { contactsService } = await import("./contactsService");
        const entry = await contactsService.saveContact(args.contactName, args.phoneNumber, args.relation);
        return {
          success: true,
          contact: entry,
          message: `Contact "${entry.name}" (+${entry.phone}) successfully saved to contacts!`,
        };
      }

      if (toolName === "set_contact_relation") {
        const { contactsService } = await import("./contactsService");
        const updated = await contactsService.setContactRelation(args.contactNameOrPhone, args.relation);
        return updated
          ? { success: true, message: `Relationship for ${updated.name} updated to "${args.relation}".` }
          : { success: false, message: `Contact "${args.contactNameOrPhone}" not found.` };
      }

      if (toolName === "set_number_persona") {
        if (!ctx.isOwner) {
          return { success: false, message: "⚠️ Access denied: Sirf Boss (DK) kisi number ka persona set kar sakte hain." };
        }
        const { contactPersonaService } = await import("./contactPersonaService");
        return await contactPersonaService.setPersona(args.targetPhoneOrName, args.personaInstruction, {
          toneLabel: args.toneLabel,
          setBy: ctx.senderName || "Boss DK",
        });
      }

      if (toolName === "remove_number_persona") {
        if (!ctx.isOwner) {
          return { success: false, message: "⚠️ Access denied: Sirf Boss (DK) custom persona hata sakte hain." };
        }
        const { contactPersonaService } = await import("./contactPersonaService");
        return await contactPersonaService.removePersona(args.targetPhoneOrName);
      }

      if (toolName === "list_number_personas") {
        if (!ctx.isOwner) {
          return { success: false, message: "⚠️ Access denied: Sirf Boss (DK) custom personas dekh sakte hain." };
        }
        const { contactPersonaService } = await import("./contactPersonaService");
        const list = await contactPersonaService.listPersonas();
        return {
          success: true,
          count: list.length,
          personas: list,
          message:
            list.length === 0
              ? "Boss, abhi kisi number par custom persona set nahi hai."
              : `🎭 Active Personas (${list.length}):\n` +
                list.map((p, i) => `${i + 1}. ${p.displayName || `+${p.phoneKey}`} (+${p.phoneKey}): ${p.personaInstruction}`).join("\n"),
        };
      }

      if (toolName === "lookup_contact_dp") {
        const { contactsService } = await import("./contactsService");
        const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
        const contact = await contactsService.findContact(args.contactNameOrPhone);
        const target = contact ? contact.phone : args.contactNameOrPhone;
        const dpRes = await whatsappIntelligenceService.fetchProfilePictureUrl(target, true);
        return { contactName: contact?.name || target, ...dpRes };
      }

      if (toolName === "lookup_contact_about_status") {
        const { contactsService } = await import("./contactsService");
        const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
        const contact = await contactsService.findContact(args.contactNameOrPhone);
        const target = contact ? contact.phone : args.contactNameOrPhone;
        const bioRes = await whatsappIntelligenceService.fetchAboutStatus(target);
        return { contactName: contact?.name || target, ...bioRes };
      }

      if (toolName === "get_recent_whatsapp_statuses") {
        const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
        const report = await whatsappIntelligenceService.getFormattedStatusesReport(
          args.limit || 20,
          args.filterContactOrPhone
        );
        return {
          totalStatusStoriesCount: report.count,
          filterApplied: args.filterContactOrPhone || "none",
          bossReview: report.bossReview,
          formattedReport: report.message,
          stories: report.stories.map((s) => ({
            senderName: s.senderName || s.senderPhone || "Contact",
            senderPhone: s.senderPhone,
            isBossStatus: !!s.isFromMe,
            viewed: !!s.viewed,
            type: s.type,
            caption: s.caption || "No text caption",
            aiVisualDescription: s.aiDescription || (s.type === "text" ? s.caption : "Visual status captured and viewed"),
            ocrText: s.ocrText,
            timePosted: s.dateStr,
          })),
        };
      }

      if (toolName === "get_whatsapp_session_ban_health") {
        const { whatsappSessionHealthEngine } = await import("./whatsapp/whatsappSessionHealthEngine");
        const report = whatsappSessionHealthEngine.getFormattedBossReport();
        const rawRisk = whatsappSessionHealthEngine.calculateBanRisk();
        return {
          banRiskScore: rawRisk.score,
          riskTier: rawRisk.tier,
          isAutoPaused: rawRisk.isAutoPaused,
          formattedReport: report,
          message: "WhatsApp session ban health telemetry retrieved successfully."
        };
      }

      if (toolName === "human_browser_action") {
        const { humanBrowserService } = await import("./humanBrowserService");
        const action = args.action || "browse";
        const query = args.urlOrQuery;
        let res: any;

        if (action === "google_search") {
          res = await humanBrowserService.searchGoogleAndInspect(query);
        } else if (action === "live_research") {
          res = await humanBrowserService.searchAndSummarizeLiveWebsite(query, {
            takeScreenshot: !!args.takeScreenshot,
          });
        } else if (action === "ecommerce_lookup") {
          res = await humanBrowserService.inspectEcommerceProduct(query);
        } else if (action === "screenshot") {
          res = await humanBrowserService.capturePageScreenshot(query);
        } else {
          res = await humanBrowserService.browseUrl(query, {
            takeScreenshot: !!args.takeScreenshot,
            extractVisionSummary: !!args.takeScreenshot,
          });
        }

        return {
          success: res.success,
          action,
          url: res.url,
          title: res.title,
          summary: res.summary || res.error || "Browser action completed.",
        };
      }

      if (toolName === "check_contact_online_status") {
        const { contactsService } = await import("./contactsService");
        const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
        const contact = await contactsService.findContact(args.contactNameOrPhone);
        const target = contact ? contact.phone : args.contactNameOrPhone;
        await whatsappIntelligenceService.subscribePresence(target);
        const presence = whatsappIntelligenceService.getContactPresence(target);
        return { contactName: contact?.name || target, ...presence };
      }

      if (toolName === "forward_contact_media_or_messages") {
        const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
        const fwdRes = await whatsappIntelligenceService.forwardMediaToBoss({
          contactNameOrPhone: args.contactNameOrPhone,
          mediaType: args.mediaType || "any",
          targetChannel: "auto",
          targetChatId: String(ctx.chatId),
        });
        return fwdRes;
      }

      if (toolName === "send_whatsapp_message") {
        const { contactsService } = await import("./contactsService");
        const { sendWhatsAppUnified } = await import("./whatsappService");
        const contact = await contactsService.findContact(args.contactNameOrPhone);
        const phone = contact ? contact.phone : String(args.contactNameOrPhone || "").replace(/\D/g, "");
        const res = await sendWhatsAppUnified(phone, args.messageText, { channel: args.channel || "whatsapp2" });
        return { success: res.success, message: res.success ? `Message successfully sent to ${args.contactNameOrPhone}!` : `Failed to send message: ${res.message}` };
      }

      if (toolName === "create_automated_cron_task") {
        const { scheduledAutomationService } = await import("./scheduledAutomationService");
        const cronRes = await scheduledAutomationService.createCronTask({
          title: args.title,
          timeString: args.timeString,
          frequency: args.frequency,
          actionType: args.actionType,
          city: args.city,
          messageBody: args.messageBody,
        });
        return cronRes;
      }

      if (toolName === "schedule_contact_message") {
        const { scheduledAutomationService } = await import("./scheduledAutomationService");
        const schedRes = await scheduledAutomationService.scheduleContactMessage({
          contactNameOrPhone: args.contactNameOrPhone,
          messageBody: args.messageBody,
          timeString: args.timeString,
          frequency: args.frequency,
        });
        return schedRes;
      }

      if (toolName === "list_scheduled_automations") {
        const { scheduledAutomationService } = await import("./scheduledAutomationService");
        const list = await scheduledAutomationService.listAutomations();
        return { activeAutomationsCount: list.length, automations: list };
      }

      if (toolName === "cancel_scheduled_automation") {
        const { scheduledAutomationService } = await import("./scheduledAutomationService");
        const cancelRes = await scheduledAutomationService.cancelAutomation(args.idOrQuery);
        return cancelRes;
      }

      if (toolName === "search_rail_pnr_status") {
        const { railRadarService } = await import("./railRadarService");
        const queryStr = String(args.pnrOrTrain || "").trim();
        if (/^\d{10}$/.test(queryStr)) {
          const pnrRes = await railRadarService.getPnrStatus(queryStr);
          return { success: pnrRes.success, pnrRes, message: pnrRes.message };
        } else {
          const liveRes = await railRadarService.getLiveTrainStatus(queryStr);
          return { success: liveRes.success, liveRes, message: liveRes.message };
        }
      }

      if (toolName === "search_web") {
        const { webCrawlerService } = await import("./webCrawlerService");
        return await webCrawlerService.searchWebSafe(String(args?.query || ""));
      }

      if (toolName === "get_weather") {
        const { weatherService } = await import("./weatherService");
        const weather = await weatherService.getCurrentWeather(args.city || "Patna");
        return { success: weather.success, weather, message: weather.message };
      }

      if (toolName === "get_news") {
        const { newsService } = await import("./newsService");
        const count = args.count ? Math.min(Math.max(Number(args.count), 1), 15) : 10;
        const allowedEngines = ["auto", "newsdata", "newsapi", "google", "public_app", "hybrid"] as const;
        const engine = (allowedEngines as readonly string[]).includes(String(args.engine || ""))
          ? (String(args.engine) as (typeof allowedEngines)[number])
          : "auto";
        const news = await newsService.getLatestNews(args.query || args.topic, args.category, "in", "en", count, engine, {
          channel: ctx.channel || "chat",
        });
        return { success: news.success, news, message: news.message };
      }

      if (toolName === "get_public_app_utility") {
        const { publicAppUtilitiesService } = await import("./publicAppUtilitiesService");
        const utilRes = await publicAppUtilitiesService.queryUtility(
          args.utilityType || "fuel",
          args.locationOrQuery,
          args.subType
        );
        return { success: utilRes.success, utility: utilRes, message: utilRes.message };
      }

      if (toolName === "get_morning_brief") {
        const { morningBriefService } = await import("./morningBriefService");
        const brief = await morningBriefService.generateMorningBrief({
          city: args.city ? String(args.city) : undefined,
        });
        return { success: brief.success, brief, message: brief.message };
      }

      if (toolName === "get_neet_nta_updates") {
        const { neetNtaSyncService } = await import("./neetNtaSyncService");
        const act = String(args.action || "latest").toLowerCase().trim();
        const limit = args.limit ? Math.min(Math.max(Number(args.limit), 1), 15) : 8;
        if (act === "sync_now") {
          return neetNtaSyncService.checkAndNotifyNewUpdates({ forceRefresh: true });
        }
        if (act === "pause") {
          const st = await neetNtaSyncService.setEnabled(false);
          return { success: true, status: st, message: "⏸️ Official NTA NEET auto-sync pause kar diya gaya hai." };
        }
        if (act === "resume") {
          const st = await neetNtaSyncService.setEnabled(true);
          return { success: true, status: st, message: "▶️ Official NTA NEET auto-sync resume ho gaya hai (every 1h -> WhatsApp & Telegram)." };
        }
        if (act === "status") {
          const st = await neetNtaSyncService.getStatus();
          return {
            success: true,
            status: st,
            message: `🩺 *NTA NEET Sync:* ${st.enabled ? "🟢 ACTIVE" : "⏸️ PAUSED"} | Tracked IDs: ${st.seenIds.length}`,
          };
        }
        return neetNtaSyncService.getLatestUpdatesSummary(limit, true);
      }

      if (toolName === "save_custom_workflow") {
        const { dynamicWorkflowService } = await import("./dynamicWorkflowService");
        return dynamicWorkflowService.saveWorkflow({
          name: String(args.name || "Custom Workflow"),
          instructionPrompt: String(args.instructionPrompt || ""),
          triggerPhrases: Array.isArray(args.triggerPhrases) ? args.triggerPhrases.map(String) : undefined,
          scheduleTime: args.scheduleTime ? String(args.scheduleTime) : undefined,
          frequency: args.frequency ? String(args.frequency) : undefined,
          createdVia: ctx.channel,
        });
      }

      if (toolName === "run_dynamic_workflow") {
        const { dynamicWorkflowService } = await import("./dynamicWorkflowService");
        const query = String(args.workflowNameOrInstruction || "").trim();
        const saved = await dynamicWorkflowService.findMatchingWorkflow(query);
        const promptToRun = saved ? saved.instructionPrompt : query;
        const execRes = await dynamicWorkflowService.runInstruction(promptToRun, {
          channel: ctx.channel,
          chatId: ctx.chatId,
          senderName: ctx.senderName,
        });
        return {
          success: execRes.success,
          workflowUsed: saved?.name || "ad_hoc",
          toolsExecuted: execRes.toolsExecuted,
          message: execRes.output,
        };
      }

      if (toolName === "list_custom_workflows") {
        const { dynamicWorkflowService } = await import("./dynamicWorkflowService");
        const workflows = await dynamicWorkflowService.listWorkflows();
        if (workflows.length === 0) {
          return {
            success: true,
            workflows: [],
            message: "Abhi koi custom workflow saved nahi hai. Bas WhatsApp/Telegram par bol dein: 'Ek workflow save karo...' aur main bana dungi!",
          };
        }
        const msg =
          `⚙️ *Saved Custom Workflows (${workflows.length}):*\n\n` +
          workflows
            .map(
              (w, i) =>
                `${i + 1}. *${w.name}*${w.scheduleTime ? ` (${w.scheduleTime} ${w.frequency || "daily"})` : ""}\n   • Triggers: ${w.triggerPhrases.join(", ")}\n   • Steps: ${w.instructionPrompt}`
            )
            .join("\n\n");
        return { success: true, workflows, message: msg };
      }

      if (toolName === "delete_custom_workflow") {
        const { dynamicWorkflowService } = await import("./dynamicWorkflowService");
        return dynamicWorkflowService.deleteWorkflow(String(args.nameOrId || ""));
      }

      if (toolName === "submit_self_code_upgrade") {
        const { codeAgentService } = await import("./codeAgentService");
        const req = await codeAgentService.createRequest(String(args.instruction || ""), "WhatsApp/Telegram Boss");
        return {
          success: true,
          requestId: req.id,
          status: req.status,
          message: `🤖 *CodeAgent Task Created (${req.id}):*\nMain codebase analyze karke plan bana rahi hoon. Plan ready hone par aapko yahin WhatsApp/Telegram par approval bhejungi (reply "yes"/"ok" to apply)!`,
        };
      }

      if (toolName === "get_cricket_scores") {
        const { humanBrowserService } = await import("./humanBrowserService");
        const query = args.teamOrQuery || "";
        const cricketRes = await humanBrowserService.getLiveCricketScoreWithChromiumFallback(query);
        return {
          success: cricketRes.success,
          source: cricketRes.source,
          openedUrl: cricketRes.openedUrl,
          matches: cricketRes.matches,
          message: cricketRes.message,
        };
      }

      if (toolName === "set_reminder_or_alarm") {
        const { toolsEngine } = await import("./toolsEngine");
        const { scheduledAutomationService } = await import("./scheduledAutomationService");
        const sourceChannel =
          ctx.channel === "telegram" || ctx.channel === "whatsapp" ? ctx.channel : undefined;

        const reminder = await toolsEngine.addReminder(
          args.title,
          args.timeString || "soon",
          args.durationMinutes || 0,
          sourceChannel
        );
        const schedRes = await scheduledAutomationService.createCronTask({
          title: `Reminder: ${args.title}`,
          timeString: args.timeString,
          frequency: "once",
          actionType: "custom_prompt",
          messageBody: `Boss! Aapka reminder time ho gaya hai: *${args.title}* ⏰`,
        });

        const timeDisplay = reminder.timeString || (schedRes.task ? schedRes.task.timeString : (args.timeString || "set time"));
        return { success: true, message: `Boss, maine aapke liye reminder set kar diya hai: "${reminder.title}" for ${timeDisplay}! Us samay Live UI, WhatsApp & Telegram par notification bhej dungi. ⏰` };
      }

      if (toolName === "schedule_meeting") {
        const { calendarEventService } = await import("./calendarEventService");
        const sourceChannel =
          ctx.channel === "telegram" || ctx.channel === "whatsapp" ? ctx.channel : undefined;
        return await calendarEventService.scheduleMeeting(
          String(args.title || "Meeting"),
          String(args.timeString || "Soon"),
          args.durationMinutes ? Number(args.durationMinutes) : 30,
          args.locationOrLink ? String(args.locationOrLink) : undefined,
          sourceChannel
        );
      }

      if (toolName === "get_upcoming_meetings") {
        const { calendarEventService } = await import("./calendarEventService");
        return await calendarEventService.getUpcomingMeetings();
      }

      if (toolName === "get_reminders") {
        const { toolsEngine } = await import("./toolsEngine");
        const all = await toolsEngine.getReminders();
        const active = all.filter((r) => !r.isCompleted);
        return {
          success: true,
          count: active.length,
          reminders: active,
          message:
            active.length > 0
              ? `Boss, aapke ${active.length} active alarms/reminders hain:\n${active.map((r) => `• "${r.title}" (${r.timeString})`).join("\n")}`
              : "Boss, abhi koi pending alarm ya reminder set nahi hai.",
        };
      }

      if (toolName === "get_entity_dossier") {
        const { entityDossierService } = await import("./entityDossierService");
        const dossier = await entityDossierService.getEntityDossier(String(args?.entityName || ""));
        return {
          success: dossier.found,
          dossier,
          message: dossier.formattedCard,
        };
      }

      if (toolName === "trigger_or_schedule_voice_call") {
        const timeStr = String(args.timeString || "").trim().toLowerCase();
        if (timeStr === "now" || timeStr === "abhi" || timeStr === "right now") {
          const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
          const card = whatsappFeatureEngine.generateLiveVoiceCallCard(ctx.senderName, true);
          return { success: true, message: "Boss, incoming voice call initiate ho gaya hai! 📞 Ring baj rahi hai.", card };
        } else {
          const { scheduledAutomationService } = await import("./scheduledAutomationService");
          const schedRes = await scheduledAutomationService.createCronTask({
            title: `Voice Call / Check-in: ${args.reason || "Scheduled Call"}`,
            timeString: args.timeString,
            frequency: "once",
            actionType: "custom_prompt",
            messageBody: `📞 *Voice Call Time, Boss!* ${args.reason ? `Topic: ${args.reason}` : "Aapne is samay call karne ko bola tha."}`,
          });
          return { success: schedRes.success, message: `Boss, aapka voice call schedule ho gaya hai: ${args.timeString}! Main us samay aapse connect karungi. 🫡📞` };
        }
      }

      if (toolName === "generate_ai_photo") {
        const { imageGenerationService } = await import("./imageGenerationService");
        const genRes = await imageGenerationService.generateImage(args.prompt, { aspectRatio: args.aspectRatio || "1:1" });
        if (genRes.success && (genRes.buffer || genRes.imageUrl) && ctx.sendPhotoFn) {
          await ctx.sendPhotoFn(
            String(ctx.chatId),
            genRes.buffer || genRes.imageUrl!,
            `✨ *AI Generated Image*\n📌 *Prompt:* _"${args.prompt}"_\n🤖 *Engine:* _${genRes.model}_`,
            ctx.messageKey
          );
          return { success: true, message: `Image generated using ${genRes.model} and delivered!` };
        }
        return { success: false, message: `Image generation failed: ${genRes.error || "Unknown error"}` };
      }

      if (toolName === "set_contact_message_quota") {
        const { whatsappDailyQuotaEngine } = await import("./whatsapp/whatsappDailyQuotaEngine");
        const res = await whatsappDailyQuotaEngine.setContactQuota(args.contactNameOrPhone, args.dailyLimit, ctx.senderName || "Boss DK");
        return { success: res.success, message: res.message, limit: res.limit };
      }

      if (toolName === "set_global_message_quota") {
        const { whatsappDailyQuotaEngine } = await import("./whatsapp/whatsappDailyQuotaEngine");
        const res = await whatsappDailyQuotaEngine.setGlobalQuota(args.scope, args.dailyLimit, ctx.senderName || "Boss DK");
        return { success: res.success, message: res.message, scope: res.scope, limit: res.limit };
      }

      if (toolName === "get_message_quotas_status") {
        const { whatsappDailyQuotaEngine } = await import("./whatsapp/whatsappDailyQuotaEngine");
        const res = await whatsappDailyQuotaEngine.getQuotaStatus(args.contactNameOrPhone);
        return { success: res.success, message: res.report, report: res.report };
      }

      if (toolName === "reset_daily_message_counters") {
        const { whatsappDailyQuotaEngine } = await import("./whatsapp/whatsappDailyQuotaEngine");
        const res = await whatsappDailyQuotaEngine.resetDailyCounters(args.contactNameOrPhone);
        return { success: res.success, message: res.message };
      }

      if (toolName === "instagram_search_user") {
        const { instagramBotService } = await import("./instagramBotService");
        const res = await instagramBotService.searchUserHumanPaced(args.query);
        return res;
      }

      if (toolName === "instagram_get_user_info") {
        const { instagramBotService } = await import("./instagramBotService");
        const res = await instagramBotService.getUserInfoLive(args.username);
        return res;
      }

      if (toolName === "instagram_send_dm") {
        const { instagramBotService } = await import("./instagramBotService");
        const res = await instagramBotService.sendMessageToTarget(args.recipient, args.message);
        return res;
      }

      if (toolName === "instagram_follow_user") {
        const { instagramBotService } = await import("./instagramBotService");
        const res = await instagramBotService.followUserHumanPaced(args.username);
        return res;
      }

      if (toolName === "instagram_unfollow_user") {
        const { instagramBotService } = await import("./instagramBotService");
        const res = await instagramBotService.unfollowUserHumanPaced(args.username);
        return res;
      }

      if (toolName === "instagram_like_post") {
        const { instagramBotService } = await import("./instagramBotService");
        const res = await instagramBotService.likeMediaHumanPaced(args.mediaId);
        return res;
      }

      if (toolName === "instagram_comment_post") {
        const { instagramBotService } = await import("./instagramBotService");
        const res = await instagramBotService.commentMediaHumanPaced(args.mediaId, args.commentText);
        return res;
      }

      if (toolName === "instagram_view_user_feed") {
        const { instagramBotService } = await import("./instagramBotService");
        const res = await instagramBotService.getUserFeedAndPostsHumanPaced(args.username, args.maxPosts || 6);
        return res;
      }

      if (toolName === "get_device_location" || toolName === "get_family_device_location") {
        const { deviceLocationTrackerService } = await import("./deviceLocationTrackerService");
        const queryTarget = String(args?.personNameOrLabel || "boss").trim();
        const res = await deviceLocationTrackerService.getDeviceLocation(queryTarget);
        return res;
      }

      if (toolName === "get_current_time" || toolName === "get_time" || toolName === "get_live_clock") {
        const { accurateTimeService } = await import("./accurateTimeService");
        return await accurateTimeService.getAccurateDateTime(
          args?.timezoneOrCity ? String(args.timezoneOrCity) : undefined
        );
      }

      if (toolName === "get_upcoming_festivals_and_holidays" || toolName === "get_public_holidays") {
        const { publicApisService } = await import("./publicApisService");
        const res = await publicApisService.getUpcomingFestivalsAndHolidays(
          args?.festivalQuery ? String(args.festivalQuery) : undefined,
          args?.year ? Number(args.year) : undefined
        );
        return res;
      }

      if (toolName === "scan_website_security") {
        const { runWebsiteSecurityScan } = await import("./websiteSecurityCommands");
        const mode = args?.scanMode === "audit" ? "audit" : args?.scanMode === "link" ? "link" : "deep";
        const report = await runWebsiteSecurityScan(String(args?.urlOrDomain || ""), mode);
        return { success: true, message: report };
      }

      if (toolName === "analyze_youtube_video") {
        const { youtubeService } = await import("./youtubeService");
        const url = String(args?.videoUrl || "");
        if (args?.question) {
          const res = await youtubeService.queryVideoTimestamp(url, String(args.question));
          return { success: true, message: res.answer, exactTimestamp: res.exactTimestamp };
        }
        const analysis = await youtubeService.analyzeVideo(url);
        return { success: true, summary: analysis, message: analysis?.summary || "YouTube analysis complete." };
      }

      if (toolName === "save_daily_update") {
        const { dailyUpdateService } = await import("./dailyUpdateService");
        await dailyUpdateService.appendUpdate(String(args?.updateText || ""));
        return { success: true, message: "📝 Aaj ka daily update save kar diya hai!" };
      }

      if (toolName === "get_daily_update") {
        const { dailyUpdateService, resolveRelativeDateIST } = await import("./dailyUpdateService");
        const date = resolveRelativeDateIST(args?.dateWord ? String(args.dateWord) : "today");
        const update = await dailyUpdateService.getUpdateForDate(date);
        return { success: true, message: update?.text || `📅 ${date} ke liye koi update saved nahi hai.` };
      }

      if (toolName === "get_routine") {
        const { bossRoutineService } = await import("./bossRoutineService");
        const slots = await bossRoutineService.getAllRoutineSlots();
        const dayArg = args?.dayQuery ? String(args.dayQuery).trim().toLowerCase() : "";
        const filtered = dayArg
          ? slots.filter((s) => `${s.title} ${s.activity}`.toLowerCase().includes(dayArg))
          : slots;
        const list = filtered.length > 0 ? filtered : slots;
        const routineText =
          list.length > 0
            ? list.map((s) => `• ${s.timeRangeStr}: ${s.title} — ${s.activity}`).join("\n")
            : "Abhi koi routine slots saved nahi hain.";
        return { success: true, message: routineText, slots: list };
      }

      if (toolName === "get_whatsapp_messages") {
        const { whatsappHistoryEngine } = await import("./whatsapp/whatsappHistoryEngine");
        const conv = await whatsappHistoryEngine.getConversationSummaryAndHistory(
          String(args?.contactNameOrPhone || "all"),
          Number(args?.limit) || 15
        );
        return { success: true, message: conv.summary || "Koi WhatsApp messages nahi mile.", summary: conv.summary };
      }

      // ── Boss-Only Google Ecosystem, Maps, Expenses & System Control Center ──
      const isBossOnlyAction = BOSS_ECOSYSTEM_TOOL_DECLARATIONS.some((d) => d.name === toolName);
      if (isBossOnlyAction && ctx.isOwner === false) {
        return { success: false, message: "⚠️ Unauthorized: Yeh control sirf Boss DK ke liye restricted hai." };
      }

      if (toolName === "get_google_sync_status") {
        const { googleSyncService } = await import("./googleSyncService");
        const status = await googleSyncService.getFullStatus();
        const a = status.auth;
        const msg = a.connected
          ? `🌐 *Google Ecosystem Sync: CONNECTED* ✅\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n👤 *Account:* ${a.email || a.name || "Linked"}\n📅 *Calendar, Contacts, Tasks, Gmail+UPI, YouTube:* Ready\n📍 *Saved Map Places:* ${status.savedPlacesCount}\n🕒 *Last Sync:* ${status.lastReport?.syncedAtIst || (status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Not synced yet")}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n💡 Sync karne ke liye likhein: _"/gsync"_`
          : a.oauthConfigured
          ? `⚠️ *Google Account Connected Nahi Hai*\nConnect link paane ke liye likhein: _"/gconnect"_`
          : `⚠️ *Google OAuth Setup Pending*\nServer .env me ${a.missingEnvVars.join(", ")} add karein.`;
        return { success: true, status, message: msg };
      }

      if (toolName === "sync_google_ecosystem") {
        const { googleSyncService } = await import("./googleSyncService");
        const domains = Array.isArray(args?.domains) ? args.domains.map(String) : undefined;
        const report = await googleSyncService.syncAll(domains as any);
        return {
          success: report.success,
          report,
          message: report.connected
            ? `🔄 *Google Ecosystem Sync Complete!* ✅\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${Object.entries(report.domains)
                .map(([k, v]) => `• *${k}:* ${v?.message || "ok"}`)
                .join("\n")}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
            : report.message,
        };
      }

      if (toolName === "get_google_connect_link") {
        const { googleAuthService } = await import("./googleAuthService");
        const res = googleAuthService.generateAuthUrl();
        if (!res.ok || !res.authUrl) {
          return { success: false, message: res.message };
        }
        return {
          success: true,
          authUrl: res.authUrl,
          message: `🔗 *Google Account Connect Link (10 min valid):*\n${res.authUrl}\n\nIs link par tap karke apna Google account approve karein — Gmail, Calendar, Contacts, Tasks aur YouTube sab sync ho jayenge! ⚡`,
        };
      }

      if (toolName === "disconnect_google_account") {
        const { googleAuthService } = await import("./googleAuthService");
        await googleAuthService.disconnect();
        return { success: true, message: "🔌 Boss, aapka Google Account safely disconnect kar diya gaya hai." };
      }

      if (toolName === "cancel_meeting") {
        const { calendarEventService } = await import("./calendarEventService");
        return await calendarEventService.cancelMeeting(String(args?.idOrTitle || ""));
      }

      if (toolName === "delete_contact") {
        const { contactsService } = await import("./contactsService");
        const del = await contactsService.deleteContact(String(args?.contactNameOrPhone || ""));
        return del.deleted
          ? { success: true, message: `🗑️ Contact "${del.name}" (+${del.phone}) delete ho gaya (Google Contacts ke saath synced).` }
          : { success: false, message: `Contact "${args?.contactNameOrPhone || ""}" nahi mila.` };
      }

      if (toolName === "complete_reminder") {
        const { toolsEngine } = await import("./toolsEngine");
        const q = String(args?.idOrTitle || "").toLowerCase().trim();
        const list = await toolsEngine.getReminders();
        const match = list.find(
          (r) => !r.isCompleted && (r.id.toLowerCase() === q || r.title.toLowerCase().includes(q))
        );
        if (!match) {
          return { success: false, message: `Active reminder "${args?.idOrTitle || ""}" nahi mila.` };
        }
        await toolsEngine.markReminderCompleted(match.id);
        return { success: true, message: `✅ Reminder "${match.title}" completed mark kar diya gaya (Google Tasks synced)!` };
      }

      if (toolName === "summarize_inbox") {
        const { gmailVoiceAssistant } = await import("./gmailVoiceAssistant");
        return await gmailVoiceAssistant.summarizeInbox();
      }

      if (toolName === "send_quick_email") {
        const { gmailVoiceAssistant } = await import("./gmailVoiceAssistant");
        return await gmailVoiceAssistant.sendQuickEmail(
          String(args?.toEmail || ""),
          String(args?.subject || ""),
          String(args?.bodyText || "")
        );
      }

      if (toolName === "sync_gmail_expenses_to_tracker") {
        const { googleSyncService } = await import("./googleSyncService");
        return await googleSyncService.syncGmailExpenses();
      }

      if (toolName === "get_expense_summary") {
        const { expenseTrackerService } = await import("./expenseTrackerService");
        return await expenseTrackerService.getExpenseSummary(args?.filterMonth ? String(args.filterMonth) : undefined);
      }

      if (toolName === "get_youtube_account_library") {
        const { googleSyncService } = await import("./googleSyncService");
        const lib = await googleSyncService.getYouTubeLibrary(Boolean(args?.refresh));
        if (!lib) {
          return { success: false, message: "Google account connect nahi hai ya YouTube library unavailable hai." };
        }
        const lines = [
          `📺 *Boss YouTube Library*`,
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
          `• *Playlists (${lib.playlists.length}):* ${lib.playlists.slice(0, 5).map((p) => `${p.title} (${p.itemCount})`).join(", ") || "None"}`,
          `• *Liked Videos (${lib.likedVideos.length}):* ${lib.likedVideos.slice(0, 5).map((v) => v.title).join(", ") || "None"}`,
          `• *Subscriptions (${lib.subscriptions.length}):* ${lib.subscriptions.slice(0, 6).map((c) => c.title).join(", ") || "None"}`,
        ];
        return { success: true, library: lib, message: lines.join("\n") };
      }

      if (toolName === "save_google_map_place") {
        const { googleSyncService } = await import("./googleSyncService");
        return await googleSyncService.saveMapPlace(
          String(args?.label || ""),
          String(args?.address || ""),
          args?.category ? String(args.category) : undefined
        );
      }

      if (toolName === "get_saved_map_places") {
        const { googleSyncService } = await import("./googleSyncService");
        const places = await googleSyncService.getSavedMapPlaces();
        return {
          success: true,
          count: places.length,
          places,
          message:
            places.length > 0
              ? `📍 *Saved Google Maps Places (${places.length}):*\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${places.map((p) => `• *${p.label}* (${p.category}): ${p.address}\n  🔗 ${p.googleMapsUrl}`).join("\n")}`
              : "Abhi koi saved Google Map place nahi hai.",
        };
      }

      if (toolName === "delete_google_map_place") {
        const { googleSyncService } = await import("./googleSyncService");
        const deleted = await googleSyncService.deleteMapPlace(String(args?.labelOrId || ""));
        return {
          success: deleted,
          message: deleted ? `🗑️ Saved place "${args?.labelOrId}" delete kar diya gaya.` : `Place "${args?.labelOrId}" nahi mila.`,
        };
      }

      if (toolName === "get_maps_directions") {
        const { googleMapsService } = await import("./googleMapsService");
        const validMode = ["driving", "walking", "bicycling", "transit"].includes(String(args?.mode || "").toLowerCase())
          ? (String(args.mode).toLowerCase() as "driving" | "walking" | "bicycling" | "transit")
          : "driving";
        return await googleMapsService.getDirections(String(args?.origin || ""), String(args?.destination || ""), validMode);
      }

      if (toolName === "search_nearby_places") {
        const { googleMapsService } = await import("./googleMapsService");
        const rawQuery = String(args?.query || "").trim();
        let place = String(args?.place || "").trim();
        let amenity = rawQuery;
        if (!place) {
          const splitMatch = rawQuery.match(/^(.+?)\s+(?:in|near|at)\s+(.+)$/i);
          if (splitMatch) {
            amenity = splitMatch[1].trim();
            place = splitMatch[2].trim();
          } else {
            place = "India";
          }
        }
        return await googleMapsService.searchNearbyPlaces(place, amenity);
      }

      if (toolName === "list_tracked_family_devices") {
        const { deviceLocationTrackerService } = await import("./deviceLocationTrackerService");
        return await deviceLocationTrackerService.listAllDevices();
      }

      if (toolName === "get_system_health_status") {
        const [
          { systemHealthService },
          { whatsappBotService },
          { googleSyncService },
          { geminiKeyPoolService },
          { fridayModeService },
          { scheduledAutomationService },
        ] = await Promise.all([
          import("./systemHealthService"),
          import("./whatsappBotService"),
          import("./googleSyncService"),
          import("./geminiKeyPoolService"),
          import("./fridayModeService"),
          import("./scheduledAutomationService"),
        ]);
        const sys = systemHealthService.getHealthMetrics();
        const wa = whatsappBotService.getStatus();
        const gStatus = await googleSyncService.getFullStatus();
        const mode = await fridayModeService.getMode();
        const automations = await scheduledAutomationService.listAutomations().catch(() => []);
        const keySummary = geminiKeyPoolService.getStatusCard();

        const msg = [
          `🖥️ *FRIDAY MASTER CONTROL & SYSTEM STATUS* ⚡`,
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
          `• *Mode:* ${mode === "mode_b" ? "Mode B (Open)" : "Mode A (Executive)"}`,
          `• *WhatsApp 2 (Baileys):* ${wa.isConnected ? "🟢 Connected" : "🔴 Disconnected"} (${whatsappBotService.isBaileysEnabled() ? "ON" : "OFF"})`,
          `• *Google Ecosystem:* ${gStatus.auth.connected ? `🟢 ${gStatus.auth.email || "Connected"}` : "🟡 Not Linked"}`,
          `• *Saved Places:* ${gStatus.savedPlacesCount} | *Active Automations:* ${automations.length}`,
          `• *Server:* ${sys.statusLevel.toUpperCase()} | RAM ${sys.memory.usagePercent}% (${sys.memory.usedGB}/${sys.memory.totalGB}) | Uptime ${sys.uptimeHours}`,
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
          keySummary,
        ].join("\n");

        return { success: true, sys, whatsapp: wa, google: gStatus, message: msg };
      }

      if (toolName === "control_app_services") {
        const act = String(args?.action || "").toLowerCase().trim();
        if (act === "baileys_on" || act === "baileys_off") {
          const { whatsappBotService } = await import("./whatsappBotService");
          const enable = act === "baileys_on";
          whatsappBotService.setBaileysEnabled(enable);
          return { success: true, message: `⚙️ WhatsApp 2 (Baileys) ab *${enable ? "ON" : "OFF"}* kar diya gaya hai.` };
        }
        if (act === "mode_a" || act === "mode_b") {
          const { fridayModeService } = await import("./fridayModeService");
          await fridayModeService.setMode(act);
          return { success: true, message: `🔄 Friday Mode switched to *${act === "mode_b" ? "Mode B" : "Mode A"}*.` };
        }
        if (act === "unpause_bot") {
          const { humanBotFirewallService } = await import("./humanBotFirewallService");
          (humanBotFirewallService as any).unpauseAll?.();
          return { success: true, message: "🟢 Bot firewall unpaused across all chats." };
        }
        if (act === "reset_quotas") {
          const { whatsappDailyQuotaEngine } = await import("./whatsapp/whatsappDailyQuotaEngine");
          const res = await whatsappDailyQuotaEngine.resetDailyCounters();
          return { success: res.success, message: res.message };
        }
        if (act === "sync_google") {
          const { googleSyncService } = await import("./googleSyncService");
          const report = await googleSyncService.syncAll();
          return { success: report.success, message: report.message };
        }
        if (act === "daily_digest") {
          const { productivityDigestService } = await import("./productivityDigestService");
          return await productivityDigestService.generateDailyWorkDigest();
        }
        return { success: false, message: `Unknown control action "${act}".` };
      }

      if (toolName === "manage_daily_5pm_digest") {
        const { proactiveExecutiveService } = await import("./proactiveExecutiveService");
        const { scheduledAutomationService } = await import("./scheduledAutomationService");
        const act = String(args?.action || "status").toLowerCase().trim();

        if (act === "trigger_now") {
          return await proactiveExecutiveService.triggerDaily5PmPulseNow();
        }
        if (act === "enable") {
          const res = await proactiveExecutiveService.configureDaily5PmDigest({ enabled: true });
          return { success: true, ...res };
        }
        if (act === "disable") {
          const res = await proactiveExecutiveService.configureDaily5PmDigest({ enabled: false });
          return { success: true, ...res };
        }
        if (act === "set_time") {
          const parsed = scheduledAutomationService.parseTimeString(String(args?.timeString || ""));
          if (!parsed) {
            return { success: false, message: "Time samajh nahi aaya Boss. Jaise '5:00 PM', '5:00 AM', 'subah 5 bje' likhein." };
          }
          const res = await proactiveExecutiveService.configureDaily5PmDigest({
            enabled: true,
            hour: parsed.hour,
            minute: parsed.minute,
          });
          return { success: true, ...res };
        }

        const cfg = await proactiveExecutiveService.getDaily5PmConfig();
        return {
          success: true,
          config: cfg,
          message: `🕔 *Daily Pulse Schedule:* ${cfg.enabled ? "🟢 ACTIVE" : "⏸️ PAUSED"} at *${cfg.formattedTime}*\n• Includes: Din & Date + Festival + Top 5 News + Purani Baatein Check-In\n• Last sent: ${cfg.lastSentDate || "Not sent yet"}`,
        };
      }

      if (toolName === "manage_human_companion") {
        const { humanCompanionService } = await import("./humanCompanionService");
        const act = String(args?.action || "status").toLowerCase().trim();

        if (act === "trigger_now") {
          const res = await humanCompanionService.triggerCompanionCheckIn({ force: true });
          return {
            success: res.dispatched,
            ...res,
            message: res.message || `Check-in status: ${res.reason}`,
          };
        }
        if (act === "enable") {
          const res = await humanCompanionService.configureCompanion({ enabled: true });
          return { success: true, ...res };
        }
        if (act === "disable") {
          const res = await humanCompanionService.configureCompanion({ enabled: false });
          return { success: true, ...res };
        }
        if (act === "set_frequency") {
          const res = await humanCompanionService.configureCompanion({
            enabled: true,
            intervalMinutes: args?.intervalMinutes ? Number(args.intervalMinutes) : undefined,
            maxDailyCheckIns: args?.maxDailyCheckIns ? Number(args.maxDailyCheckIns) : undefined,
          });
          return { success: true, ...res };
        }

        const st = await humanCompanionService.getCompanionStatus();
        return {
          success: true,
          status: st,
          message: `💬 *Natural Human Check-In (WA + TG):* ${st.enabled ? "🟢 ACTIVE" : "⏸️ PAUSED"}\n• Daytime gap: ~${st.daytimeGapMinutes} mins | Evening/Night gap: ~${st.eveningGapMinutes} mins\n• Sent today: ${st.sentTodayCount}/${st.maxDailyCheckIns}`,
        };
      }

      if (toolName === "create_and_send_pdf") {
        const { pdfGeneratorService } = await import("./pdfGeneratorService");
        const pdfRes = await pdfGeneratorService.createPdf({
          title: args?.title ? String(args.title) : undefined,
          topicOrContent: String(args?.topicOrContent || ""),
          useAiExpansion: args?.useAiExpansion !== false,
        });

        const caption = `📄 *${pdfRes.title}*\n_Generated by FRIDAY AI (${pdfRes.engine === "chromium" ? "Rich PDF" : "Instant PDF"})_`;
        const targetContact = args?.targetContactOrPhone ? String(args.targetContactOrPhone).trim() : "";

        if (targetContact) {
          const { contactsService } = await import("./contactsService");
          const { whatsappBotService } = await import("./whatsappBotService");
          const contact = await contactsService.findContact(targetContact);
          const targetPhone = contact ? contact.phone : targetContact.replace(/[\s\-\(\)\+]/g, "");
          const sendRes = await whatsappBotService.sendDocumentMessage(
            targetPhone,
            pdfRes.buffer,
            pdfRes.fileName,
            caption,
            "application/pdf"
          );
          return {
            success: sendRes.success,
            fileName: pdfRes.fileName,
            engine: pdfRes.engine,
            message: sendRes.success
              ? `📄 PDF *"${pdfRes.fileName}"* successfully ${contact?.name || targetPhone} ko WhatsApp par bhej diya gaya hai!`
              : `⚠️ PDF ban gaya (${pdfRes.fileName}), par send fail hua: ${sendRes.message}`,
          };
        }

        if (ctx.sendDocumentFn) {
          const sendRes = await ctx.sendDocumentFn(String(ctx.chatId), pdfRes.buffer, pdfRes.fileName, caption);
          if (sendRes && sendRes.success === false) {
            return { success: false, fileName: pdfRes.fileName, message: sendRes.error || sendRes.message || "PDF send failed." };
          }
          return {
            success: true,
            fileName: pdfRes.fileName,
            engine: pdfRes.engine,
            message: `📄 Boss, PDF *"${pdfRes.fileName}"* bana kar bhej diya hai!`,
          };
        }

        if (ctx.channel === "telegram") {
          const { telegramBotService } = await import("./telegramBotService");
          const tgRes = await telegramBotService.sendDocument(String(ctx.chatId), pdfRes.buffer, pdfRes.fileName, caption);
          return {
            success: tgRes.success,
            fileName: pdfRes.fileName,
            engine: pdfRes.engine,
            message: tgRes.success
              ? `📄 Boss, PDF *"${pdfRes.fileName}"* Telegram par bhej diya hai!`
              : `⚠️ Telegram PDF send failed: ${tgRes.error}`,
          };
        }

        const { whatsappBotService } = await import("./whatsappBotService");
        const waRes = await whatsappBotService.sendDocumentMessage(
          String(ctx.chatId),
          pdfRes.buffer,
          pdfRes.fileName,
          caption,
          "application/pdf"
        );
        return {
          success: waRes.success,
          fileName: pdfRes.fileName,
          engine: pdfRes.engine,
          message: waRes.success
            ? `📄 Boss, PDF *"${pdfRes.fileName}"* WhatsApp par bhej diya hai!`
            : `⚠️ WhatsApp PDF send failed: ${waRes.message}`,
        };
      }

      if (toolName === "ncert_textbook_lookup") {
        const { ncertTextbookService } = await import("./ncertTextbookService");
        const res = await ncertTextbookService.queryTextbook({
          question: String(args?.query || ""),
          classLevel: args?.classLevel ? Number(args.classLevel) : undefined,
          subject: args?.subject ? String(args.subject) : undefined,
          chapter: args?.chapter ? Number(args.chapter) : undefined,
          pageNumber: args?.pageNumber ? Number(args.pageNumber) : undefined,
          medium: args?.medium === "hi" || args?.medium === "ur" ? args.medium : undefined,
        });

        if (args?.sendPdf && res.pdfBuffer && res.fileName) {
          const caption = `📚 *${res.book?.title || "NCERT Textbook"} — Chapter ${res.chapter || 1}*\n🔗 ${res.pdfUrl || ""}`;
          if (ctx.sendDocumentFn) {
            await ctx.sendDocumentFn(String(ctx.chatId), res.pdfBuffer, res.fileName, caption);
          } else if (ctx.channel === "telegram") {
            const { telegramBotService } = await import("./telegramBotService");
            await telegramBotService.sendDocument(String(ctx.chatId), res.pdfBuffer, res.fileName, caption);
          } else {
            const { whatsappBotService } = await import("./whatsappBotService");
            await whatsappBotService.sendDocumentMessage(String(ctx.chatId), res.pdfBuffer, res.fileName, caption, "application/pdf");
          }
        }

        return {
          success: res.success,
          source: res.source,
          book: res.book,
          chapter: res.chapter,
          pageNumber: res.pageNumber,
          pdfUrl: res.pdfUrl,
          readerUrl: res.readerUrl,
          message: res.message,
        };
      }

      if (toolName === "chromium_live_web_research") {
        const { humanBrowserService } = await import("./humanBrowserService");
        const query = String(args?.query || "").trim();
        const res = await humanBrowserService.searchAndSummarizeLiveWebsite(query, {
          takeScreenshot: Boolean(args?.takeScreenshot),
        });

        if (res.success && res.screenshotBuffer && args?.takeScreenshot) {
          const caption = `🌐 *Live Chromium Website:* ${res.title || res.openedUrl || query}`;
          if (ctx.sendPhotoFn) {
            await ctx.sendPhotoFn(String(ctx.chatId), res.screenshotBuffer, caption, ctx.messageKey).catch(() => {});
          } else if (ctx.channel === "telegram") {
            const { telegramBotService } = await import("./telegramBotService");
            await telegramBotService.sendPhoto(String(ctx.chatId), res.screenshotBuffer, caption).catch(() => {});
          } else {
            const { whatsappBotService } = await import("./whatsappBotService");
            await whatsappBotService.sendPhotoMessage(String(ctx.chatId), res.screenshotBuffer, caption, ctx.messageKey).catch(() => {});
          }
        }

        return {
          success: res.success,
          openedUrl: res.openedUrl || res.url,
          title: res.title,
          sources: res.sources || [],
          message: res.summary || res.error || "Live web research complete.",
        };
      }
    } catch (err: any) {
      console.warn(`[SemanticIntentEngine] Tool execution error for ${toolName}:`, err);
      return { error: err?.message || String(err) };
    }
    return { status: "unknown_tool" };
  }
}

export const semanticIntentEngine = new SemanticIntentEngine();
