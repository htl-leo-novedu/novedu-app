import { ChevronDownIcon, MessageSquareIcon, PresentationIcon, ZapIcon } from "@/components/icons";
import { ActionMenu } from "@/components/list/action-menu";
import { buttonVariants } from "@/components/ui/button";
import { TUTOR_RESPONSE_STYLE_TITLES, type TutorResponseStyle } from "@/lib/tutor-response-style";
import { cn } from "@/lib/utils";

const RESPONSE_STYLES = {
  direct: {
    description: "Explain the concept without routine follow-up questions.",
    icon: ZapIcon,
  },
  guided: {
    description: "Work through hints and questions, one step at a time.",
    icon: MessageSquareIcon,
  },
  visual: {
    description: "Use diagrams and examples to show how things fit together.",
    icon: PresentationIcon,
  },
} satisfies Record<TutorResponseStyle, { description: string; icon: typeof ZapIcon }>;

const styleOptions = Object.keys(RESPONSE_STYLES) as TutorResponseStyle[];

export function ResponseStyleMenu({
  value,
  onChange,
}: {
  value: TutorResponseStyle;
  onChange: (style: TutorResponseStyle) => void;
}) {
  const { icon: Icon } = RESPONSE_STYLES[value];
  return (
    <ActionMenu
      label="Response style"
      hint="Preview only. Your tutor still follows the activity’s instructions."
      triggerClassName={cn(
        buttonVariants({ variant: "outline", size: "md" }),
        "border-transparent px-2.5 font-medium text-foreground/75 aria-expanded:bg-foreground/5",
      )}
      items={styleOptions.map((style) => {
        const { description, icon: StyleIcon } = RESPONSE_STYLES[style];
        return {
          kind: "button",
          label: TUTOR_RESPONSE_STYLE_TITLES[style],
          description,
          icon: <StyleIcon />,
          checked: value === style,
          onSelect: () => onChange(style),
        };
      })}
    >
      <Icon className="text-foreground/60" />
      <span className="sr-only">Response style </span>
      {TUTOR_RESPONSE_STYLE_TITLES[value]}
      <ChevronDownIcon className="text-foreground/60" />
    </ActionMenu>
  );
}
