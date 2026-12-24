import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { useRef, useState } from "react";
import { Image, KeyboardAvoidingView, Text, View } from "react-native";
import { Choices, Confirm, Frame, isPicture, useReply, useSnapshot } from "./card.tsx";
import { picturePage } from "./frame.ts";
import { parseWidth } from "./view.ts";

/** "Show full size": the card's snapshot filling the whole screen. */
export function Screen({ client, params, theme, layout }: PluginScreenProps & { client: PluginClientContext }) {
  const { agentId, rowId, kind, mime } = params;
  const { text, failed } = useSnapshot(client, agentId, rowId, true);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const area = useRef<View>(null);
  const [top, setTop] = useState(0);
  const { note, done, asked, reply, ask, dismiss, setNote } = useReply(client, agentId, rowId);
  // `""` or a missing param (a screen opened from an old link) means no choices.
  const choices = (params.choices ?? "").split("|").filter(Boolean);
  const line = [{ color: theme.colors.foregroundMuted }, styles.line];

  let body;
  if (failed) body = <Text style={line}>The file could not be loaded.</Text>;
  else if (text === null || size.width === 0 || size.height === 0) body = <Text style={line}>Loading…</Text>;
  // On Android a picture goes into a page too: two fingers zoom it there.
  else if (isPicture(kind, mime) && layout.platform !== "android") body = <Image source={{ uri: `data:${mime};base64,${text}` }} style={size} resizeMode="contain" />;
  else
    body = (
      <Frame
        html={kind === "html" ? text : picturePage(mime, text)}
        // `""` or a missing param means none; the frame checks the pattern again.
        anchor={params.anchor || null}
        width={parseWidth(params.width)}
        available={size.width}
        availableHeight={size.height}
        onAsk={ask}
        onNote={setNote}
      />
    );

  // The choices and the note sit below the measured area, so the frame shrinks to make room for them.
  // Android lays its keyboard over the screen; a field at the page's end would be typed in unseen. React Native does not
  // count what is above this view, Paseo's header, so it is told.
  return (
    <KeyboardAvoidingView
      behavior="padding"
      enabled={layout.platform === "android"}
      keyboardVerticalOffset={top}
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
    >
      <View
        ref={area}
        style={{ flex: 1 }}
        onLayout={({ nativeEvent }) => {
          setSize({ width: nativeEvent.layout.width, height: nativeEvent.layout.height });
          area.current?.measureInWindow((_x, y) => setTop(y));
        }}
      >
        {body}
      </View>
      <Choices choices={choices} disabled={done} theme={theme} onChoose={reply} />
      {note === null ? null : <Text style={line}>{note}</Text>}
      <Confirm text={asked} theme={theme} onSend={reply} onClose={dismiss} />
    </KeyboardAvoidingView>
  );
}

const styles = { line: { paddingHorizontal: 12, paddingVertical: 8 } } as const;
