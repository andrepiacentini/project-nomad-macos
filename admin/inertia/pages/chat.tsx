import { Head, usePage } from '@inertiajs/react'
import ChatComponent from '~/components/chat'
import { serviceDisplayName } from '~/lib/serviceText'

export default function Chat(props: { settings: { chatSuggestionsEnabled: boolean } }) {
  const { aiAssistantName } = usePage<{ aiAssistantName: string }>().props
  return (
    <div className="w-full h-full">
      <Head title={serviceDisplayName(aiAssistantName)} />
      <ChatComponent enabled={true} suggestionsEnabled={props.settings.chatSuggestionsEnabled} />
    </div>
  )
}
