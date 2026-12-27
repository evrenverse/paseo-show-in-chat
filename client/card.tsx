import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, type PluginClientContext, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { HtmlFrame, Modal, ScrollView, type HtmlFrameErrorEvent } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Image, Platform, Pressable, Text, View, type ViewStyle } from "react-native";
import { linkRpc, readRpc, replyRpc, type CardData } from "../shared/contracts.ts";
import { mayProbe, reachable } from "./browser.ts";
import { nextRequest, pageHtml, picturePage, readReply } from "./frame.ts";
import { formatBytes, loadSnapshot } from "./load.ts";
import { scaledPage } from "./scale.ts";
import { frameBox } from "./view.ts";

// A card without a width follows its page up to this height; a longer page scrolls inside the frame.
const CARD_HEIGHT = { max: 900 } as const;

const REASONS: Record<NonNullable<CardData["error"]>, string> = {
  "not-found": "File not found.",
  "not-allowed": "The file is outside the allowed folders.",
  "wrong-type": "This file type is not shown.",
  "too-large": "The file is too large or unreadable.",
};

const REPLY_NOTES = { answered: "Already answered.", failed: "Answer not sent." } as const;

type CardProps = PluginTimelineItemProps<CardData> & { client: PluginClientContext };

export function Card({ client, agentId, item, theme, layout }: CardProps) {
  const { rowId, title, path, kind, mime, width, bytes, error, reason, choices, anchor } = item.data;
  const { text, failed } = useSnapshot(client, agentId, rowId, error === null);
  const local = useOnDaemonComputer(client, agentId, rowId, mime, error === null && mayProbe(layout.platform, DESKTOP, HOSTNAME));
  const [available, setAvailable] = useState(0);
  const [unreadable, setUnreadable] = useState(false);
  const { note, done, asked, reply, ask, dismiss, setNote } = useReply(client, agentId, rowId);
  const muted = { color: theme.colors.foregroundMuted };

  // A fresh address on each press: one fetched when the card mounted dies with a daemon restart or plugin reload.
  const openBrowser = () =>
    client
      .rpc(linkRpc, { agentId, rowId, mime })
      .then(({ url }) => openExternalUrl(anchor ? `${url}#${anchor}` : url))
      .catch((reason: unknown) => console.error("show-in-chat: open failed", reason));

  const open = () =>
    client.openScreen({
      screenId: "view",
      params: {
        agentId,
        rowId,
        title,
        kind,
        mime,
        width: width === null ? "" : String(width),
        choices: choices.join("|"),
        anchor: anchor ?? "",
      },
    });

  let body;
  if (error !== null) body = <Text style={[muted, styles.line]}>{reason ?? REASONS[error]}</Text>;
  else if (failed || unreadable) body = <Text style={[muted, styles.line]}>The file could not be loaded.</Text>;
  else if (text === null || available === 0) body = <Text style={[muted, styles.line]}>Loading…</Text>;
  else if (isPicture(kind, mime)) body = <CardImage uri={`data:${mime};base64,${text}`} available={available} onFail={() => setUnreadable(true)} />;
  else body = <Frame html={kind === "html" ? text : picturePage(mime, text)} anchor={anchor} width={width} available={available} availableHeight={null} onAsk={ask} onNote={setNote} />;

  return (
    <View style={[styles.card, { borderColor: theme.colors.border }]}>
      <View style={styles.header}>
        <Text numberOfLines={1} style={[styles.title, { color: theme.colors.foreground }]}>
          {title}
        </Text>
        {error === null ? (
          <Pressable accessibilityRole="button" onPress={open} style={({ pressed }) => buttonStyle(theme, pressed)}>
            <Text style={{ color: theme.colors.foreground }}>Show full size</Text>
          </Pressable>
        ) : null}
        {local ? (
          <Pressable accessibilityRole="button" onPress={openBrowser} style={({ pressed }) => buttonStyle(theme, pressed)}>
            <Text style={{ color: theme.colors.foreground }}>Show in default browser</Text>
          </Pressable>
        ) : null}
      </View>
      <View onLayout={(event) => setAvailable(event.nativeEvent.layout.width)}>{body}</View>
      {error === null ? <Choices choices={choices} disabled={done} theme={theme} onChoose={reply} /> : null}
      {note === null ? null : <Text style={[muted, styles.line]}>{note}</Text>}
      <Text numberOfLines={1} style={[muted, styles.footer]}>
        {bytes > 0 ? `${path} · ${formatBytes(bytes)}` : path}
      </Text>
      <Confirm text={asked} theme={theme} onSend={reply} onClose={dismiss} />
    </View>
  );
}

/**
 * The card's note and its one reply, shared by the page's `paseo.reply` and the choice buttons. A choice button
 * replies at once; a page only asks, and `asked` waits in the dialog for the owner.
 */
export function useReply(client: PluginClientContext, agentId: string, rowId: string) {
  const [note, setNote] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const replied = useRef(false);
  const reply = (text: string) => {
    // One reply per card; the server refuses a second one too.
    if (replied.current || !text) return;
    replied.current = true;
    setDone(true);
    setAsked(null);
    // A failed reply says so: the owner then types the answer by hand.
    client.rpc(replyRpc, { agentId, rowId, text }).then(
      ({ status }) => {
        if (status !== "sent") console.warn(`show-in-chat: reply ${status}`);
        setNote(status === "sent" ? `Sent: ${text}` : REPLY_NOTES[status]);
      },
      (reason: unknown) => {
        console.error("show-in-chat: reply failed", reason);
        setNote(REPLY_NOTES.failed);
      },
    );
  };
  const ask = (text: string) => setAsked((open) => nextRequest(open, replied.current, text));
  return { note, done, asked, reply, ask, dismiss: () => setAsked(null), setNote };
}

/** The dialog a page's reply waits in. Mounted only while a page asks, so a card holds no dialog until then. */
export function Confirm({ text, theme, onSend, onClose }: { text: string | null; theme: PluginTheme; onSend(text: string): void; onClose(): void }) {
  if (text === null) return null;
  const label = { color: theme.colors.foreground };
  return (
    <Modal title="Send answer?" open onOpenChange={(open) => (open ? undefined : onClose())}>
      <Modal.Content>
        <Text style={label}>“{text}”</Text>
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => buttonStyle(theme, pressed)}>
            <Text style={label}>Cancel</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => onSend(text)} style={({ pressed }) => buttonStyle(theme, pressed)}>
            <Text style={label}>Send</Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}

/** One button per choice, wrapping onto more lines; dimmed and off once the card has replied. */
export function Choices({ choices, disabled, theme, onChoose }: { choices: string[]; disabled: boolean; theme: PluginTheme; onChoose(text: string): void }) {
  if (choices.length === 0) return null;
  return (
    <View style={styles.choices}>
      {choices.map((choice, index) => (
        <Pressable
          key={index}
          accessibilityRole="button"
          disabled={disabled}
          onPress={() => onChoose(choice)}
          style={({ pressed }) => [buttonStyle(theme, pressed), disabled && styles.off]}
        >
          <Text style={{ color: theme.colors.foreground }}>{choice}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function buttonStyle(theme: PluginTheme, pressed: boolean) {
  return [styles.button, { borderColor: theme.colors.border, backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1 }];
}

/** The row's snapshot once `wanted`; `failed` after a rejected load. Shared by the card and the screen. */
export function useSnapshot(client: PluginClientContext, agentId: string, rowId: string, wanted: boolean) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    setText(null);
    setFailed(false);
    loadSnapshot((input) => client.rpc(readRpc, input), agentId, rowId).then(
      (loaded) => current && setText(loaded),
      (reason: unknown) => {
        console.error("show-in-chat: snapshot failed", reason);
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [wanted, agentId, rowId]);
  return { text, failed };
}

// Paseo's desktop app marks its window with `paseoDesktop`; the native apps have no location.
const DESKTOP = typeof (globalThis as { paseoDesktop?: unknown }).paseoDesktop === "object";
const HOSTNAME = (globalThis as { location?: { hostname?: string } }).location?.hostname ?? "";

/** Once `wanted`: whether this app runs on the daemon's computer and the card has a snapshot to show there. */
function useOnDaemonComputer(client: PluginClientContext, agentId: string, rowId: string, mime: string, wanted: boolean): boolean {
  const [local, setLocal] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    setLocal(false);
    client
      .rpc(linkRpc, { agentId, rowId, mime })
      .then(async (link) => {
        if ((await reachable(link.probe, link.id)) && current) setLocal(true);
      })
      .catch((reason: unknown) => console.error("show-in-chat: link failed", reason));
    return () => {
      current = false;
    };
  }, [wanted, agentId, rowId, mime]);
  return local;
}

/** Whether React Native draws the file itself. It draws no SVG in the native apps: there one goes into a page. */
export const isPicture = (kind: string, mime: string): boolean => kind === "image" && (mime !== "image/svg+xml" || Platform.OS === "web");

// At most the card's width and never larger than the picture itself, keeping its aspect ratio. A picture that cannot
// be read fails the card's load instead of leaving its body empty.
function CardImage({ uri, available, onFail }: { uri: string; available: number; onFail(): void }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const fail = (reason: unknown) => {
    console.error("show-in-chat: image size failed", reason);
    onFail();
  };
  useEffect(() => {
    // Android's getSize refuses data: addresses; there the loaded picture tells its size.
    if (Platform.OS !== "android") Image.getSize(uri, (width, height) => setSize({ width, height }), fail);
  }, [uri]);
  if (size === null && Platform.OS !== "android") return null;
  const width = size === null ? available : Math.min(size.width, available);
  return (
    <Image
      source={{ uri }}
      style={{ width, height: size === null ? 1 : (width * size.height) / size.width }}
      resizeMode="contain"
      onLoad={({ nativeEvent }) => size ?? setSize(nativeEvent.source)}
      onError={({ nativeEvent }) => fail(nativeEvent.error)}
    />
  );
}

/** The page's frame; `availableHeight: null` sizes it as a card, a number fills a screen of that height. */
export function Frame(props: {
  html: string;
  anchor: string | null;
  width: number | null;
  available: number;
  availableHeight: number | null;
  onAsk(text: string): void;
  onNote(note: string): void;
}) {
  const { html, anchor, width, available, availableHeight, onAsk, onNote } = props;
  const fills = availableHeight !== null;
  const inside = Platform.OS === "android" && (fills || width !== null);
  // One string per page: a new one each render would have Paseo's frame compare megabytes.
  const page = useMemo(() => {
    const own = pageHtml(html, anchor);
    return inside ? scaledPage(own, width, fills) : own;
  }, [html, anchor, inside, width, fills]);
  const frame = {
    html: page,
    // A page can post anything; only its reply request counts, and the owner still confirms that.
    onMessage: (message: unknown) => {
      const text = readReply(message);
      if (text !== null) onAsk(text);
    },
    onError: (event: HtmlFrameErrorEvent) => {
      if (event.type === "navigation") onNote("The page tried to open another address and was stopped.");
      if (event.type === "load") onNote("The file could not be loaded.");
    },
  };

  if (fills && inside) {
    // One finger moves a zoomed page sideways. Paseo opens its sidebar on such a swipe unless it begins on a horizontal
    // scroller; this one has nothing to scroll itself.
    return (
      <ScrollView horizontal scrollEnabled={false} style={[styles.page, styles.fill]} contentContainerStyle={{ width: available, height: availableHeight }}>
        <HtmlFrame {...frame} fill />
      </ScrollView>
    );
  }
  if (fills && width === null) {
    return (
      <View style={[styles.page, styles.fill]}>
        <HtmlFrame {...frame} fill />
      </View>
    );
  }
  // Without a width Paseo's frame follows its page.
  if (width === null) {
    return (
      <View style={styles.page}>
        <HtmlFrame {...frame} autoHeight={CARD_HEIGHT} height={300} />
      </View>
    );
  }
  const box = frameBox({ width, availableWidth: available, availableHeight });
  if (inside) {
    return (
      <View style={styles.page}>
        <HtmlFrame {...frame} height={box.boxHeight} />
      </View>
    );
  }
  // A transform scales the frame's finished picture, which blurs its text; on web CSS zoom reaches the page instead, so
  // it keeps its layout width and draws at its size on screen. A transform does not shrink the layout box, so the outer
  // box clips it.
  const fit = Platform.OS === "web" ? ({ zoom: box.scale } as ViewStyle) : { transform: [{ scale: box.scale }], transformOrigin: "left top" };
  return (
    <View style={[styles.page, { height: box.boxHeight, overflow: "hidden" }]}>
      <View style={[{ width: box.frameWidth, height: box.frameHeight }, fit]}>
        <HtmlFrame {...frame} height={box.frameHeight} />
      </View>
    </View>
  );
}

const styles = {
  card: { borderWidth: 1, borderRadius: 8, overflow: "hidden", marginVertical: 4 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingVertical: 8 },
  title: { flex: 1, fontWeight: "600" },
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 },
  off: { opacity: 0.5 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  // Pages are designed light: on a dark theme a transparent frame leaves their black text unreadable.
  page: { backgroundColor: "#ffffff" },
  fill: { flex: 1 },
  line: { paddingHorizontal: 12, paddingVertical: 8 },
  footer: { paddingHorizontal: 12, paddingVertical: 6, fontSize: 12 },
} as const;
