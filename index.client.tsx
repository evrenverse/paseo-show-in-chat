import type { PluginClientContext, PluginScreenProps, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Card } from "./client/card.tsx";
import { Screen } from "./client/screen.tsx";
import { CARD_KIND, CARD_VERSION, cardData, type CardData } from "./shared/contracts.ts";

export default function contribute(client: PluginClientContext): () => void {
  const cleanups = [
    client.addTimelineRenderer({
      kind: CARD_KIND,
      version: CARD_VERSION,
      schema: cardData,
      Component: (props: PluginTimelineItemProps<CardData>) => <Card {...props} client={client} />,
    }),
    client.addScreen({
      id: "view",
      // A screen opened from an old link or by hand may lack the param.
      title: (params) => params.title ?? "",
      Component: (props: PluginScreenProps) => <Screen {...props} client={client} />,
    }),
  ];
  return () => cleanups.forEach((cleanup) => void cleanup());
}
