package com.kaytom.app;

import android.content.Context;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Uygulama içi hazır zil/bildirim tonlarını (Klasik, Dijital, Melodi, Modern,
 * İş/Resmi) çalınabilir WAV dosyasına üretir. JS tarafındaki `kx/tones.ts`
 * notalarıyla birebir aynı tabloyu kullanır; böylece uygulama açıkken Web
 * Audio ile duyulan ton, kilitli ekranda bildirim kanalı üzerinden de aynı çalar.
 *
 * Tonlar 22050 Hz / 16-bit mono PCM olarak üretilir (küçük, hızlı üretilir).
 */
public final class KaytomToneGenerator {

    private static final int SAMPLE_RATE = 22050;
    private static final String SUB_DIR = "custom_sounds";

    /** Bir nota: frekans, başlangıç saniyesi, süre saniyesi, dalga türü. */
    private static final class Note {
        final double freq;
        final double start;
        final double duration;
        final String wave;

        Note(double freq, double start, double duration, String wave) {
            this.freq = freq;
            this.start = start;
            this.duration = duration;
            this.wave = wave;
        }
    }

    /** JS `CALL_TONES` ile senkron tutulmalıdır (kx/tones.ts). */
    private static Note[] notesFor(String toneId) {
        if (toneId == null) return null;
        switch (toneId) {
            case "classic":
                return new Note[]{ new Note(660, 0, 1.1, "sine"), new Note(880, 0, 1.1, "sine") };
            case "digital":
                return new Note[]{
                        new Note(880, 0, 0.18, "square"), new Note(880, 0.3, 0.18, "square"),
                        new Note(880, 0.6, 0.18, "square"), new Note(1175, 0.9, 0.35, "square")
                };
            case "melody":
                return new Note[]{
                        new Note(523, 0, 0.3, "triangle"), new Note(659, 0.3, 0.3, "triangle"),
                        new Note(784, 0.6, 0.3, "triangle"), new Note(1046, 0.9, 0.6, "triangle")
                };
            case "modern":
                return new Note[]{
                        new Note(659, 0, 0.4, "sine"), new Note(784, 0.3, 0.4, "sine"),
                        new Note(659, 0.6, 0.4, "sine"), new Note(988, 0.9, 0.8, "sine")
                };
            case "business":
                return new Note[]{
                        new Note(392, 0, 0.45, "sine"), new Note(392, 0.4, 0.45, "sine"),
                        new Note(523, 0.8, 0.45, "sine"), new Note(392, 1.2, 0.8, "sine")
                };
            default:
                return null;
        }
    }

    /** JS `MESSAGE_TONES` ile senkron tutulmalıdır (kx/tones.ts). */
    private static Note[] messageNotesFor(String toneId) {
        if (toneId == null) return null;
        switch (toneId) {
            case "classic":
                return new Note[]{ new Note(660, 0, 0.24, "sine"), new Note(880, 0.12, 0.24, "sine") };
            case "chime":
                return new Note[]{
                        new Note(784, 0, 0.2, "sine"), new Note(988, 0.15, 0.2, "sine"),
                        new Note(1175, 0.3, 0.35, "sine")
                };
            case "bubble":
                return new Note[]{
                        new Note(520, 0, 0.12, "triangle"), new Note(390, 0.1, 0.18, "triangle")
                };
            case "bell":
                return new Note[]{
                        new Note(1046, 0, 0.55, "triangle"), new Note(1318, 0.04, 0.55, "triangle")
                };
            case "drop":
                return new Note[]{
                        new Note(880, 0, 0.1, "sine"), new Note(660, 0.08, 0.1, "sine"),
                        new Note(440, 0.16, 0.22, "sine")
                };
            default:
                return null;
        }
    }

    /**
     * Tonu içeren WAV dosyasını (varsa yeniden üretmeden) döndürür.
     * `category` = "call" | "message"; "none" tonu için null döner.
     */
    public static File ensureToneWav(Context context, String category, String toneId) throws IOException {
        if ("none".equals(toneId)) return null;
        Note[] notes = "message".equals(category) ? messageNotesFor(toneId) : notesFor(toneId);
        if (notes == null || notes.length == 0) return null;
        File dir = new File(context.getFilesDir(), SUB_DIR);
        if (!dir.exists()) dir.mkdirs();
        File wav = new File(dir, "kaytom_tone_" + sanitize(category) + "_" + sanitize(toneId) + ".wav");
        if (wav.exists() && wav.length() > 44) return wav;

        // Toplam süre: son notanın bitişi + kısa kuyruk (en az 2 sn).
        double end = 0;
        for (Note note : notes) {
            end = Math.max(end, note.start + note.duration);
        }
        double totalSeconds = Math.max(2.0, Math.min(3.0, end + 0.15));
        int totalSamples = (int) Math.round(totalSeconds * SAMPLE_RATE);

        short[] samples = new short[totalSamples];
        for (Note note : notes) {
            int startSample = (int) Math.round(note.start * SAMPLE_RATE);
            int noteSamples = (int) Math.round(note.duration * SAMPLE_RATE);
            double attackSamples = Math.max(1, SAMPLE_RATE * 0.012);
            for (int i = 0; i < noteSamples && startSample + i < totalSamples; i++) {
                double t = (double) i / SAMPLE_RATE;
                double value;
                if ("square".equals(note.wave)) {
                    value = Math.sin(2 * Math.PI * note.freq * t) >= 0 ? 1.0 : -1.0;
                } else if ("triangle".equals(note.wave)) {
                    double period = 1.0 / note.freq;
                    double phase = (t % period) / period;
                    value = phase < 0.5 ? 4 * phase - 1 : 3 - 4 * phase;
                } else {
                    value = Math.sin(2 * Math.PI * note.freq * t);
                }
                // Basit saldırı/sönüm zarfları (tık sesini önler).
                double env;
                if (i < attackSamples) {
                    env = i / attackSamples;
                } else {
                    double remaining = noteSamples - i;
                    double releaseSamples = Math.min(noteSamples * 0.1, SAMPLE_RATE * 0.05);
                    env = remaining < releaseSamples ? remaining / releaseSamples : 1.0;
                }
                int index = startSample + i;
                samples[index] += (short) Math.round(value * env * 0.55 * Short.MAX_VALUE);
            }
        }

        writeWav(wav, samples, totalSamples);
        try {
            wav.setReadable(true, false);
        } catch (Exception ignored) { }
        return wav;
    }

    private static void writeWav(File target, short[] samples, int count) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(count * 2 + 44);
        int dataSize = count * 2;
        // RIFF başlığı
        writeAscii(bytes, "RIFF");
        writeIntLE(bytes, 36 + dataSize);
        writeAscii(bytes, "WAVE");
        writeAscii(bytes, "fmt ");
        writeIntLE(bytes, 16);
        writeShortLE(bytes, 1);            // PCM
        writeShortLE(bytes, 1);            // mono
        writeIntLE(bytes, SAMPLE_RATE);
        writeIntLE(bytes, SAMPLE_RATE * 2); // byte rate
        writeShortLE(bytes, 2);            // block align
        writeShortLE(bytes, 16);           // bits per sample
        writeAscii(bytes, "data");
        writeIntLE(bytes, dataSize);
        for (int i = 0; i < count; i++) {
            writeShortLE(bytes, samples[i]);
        }
        try (FileOutputStream out = new FileOutputStream(target)) {
            out.write(bytes.toByteArray());
        }
    }

    private static void writeAscii(ByteArrayOutputStream out, String value) {
        for (int i = 0; i < value.length(); i++) out.write(value.charAt(i));
    }

    private static void writeIntLE(ByteArrayOutputStream out, int value) {
        out.write(value & 0xFF);
        out.write((value >> 8) & 0xFF);
        out.write((value >> 16) & 0xFF);
        out.write((value >> 24) & 0xFF);
    }

    private static void writeShortLE(ByteArrayOutputStream out, int value) {
        out.write(value & 0xFF);
        out.write((value >> 8) & 0xFF);
    }

    private static String sanitize(String value) {
        return value == null ? "tone" : value.replaceAll("[^\\w\\-]", "_");
    }

    private KaytomToneGenerator() { }
}
