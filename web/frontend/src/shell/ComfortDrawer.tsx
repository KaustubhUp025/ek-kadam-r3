// "Sound and comfort" (S1.5, UI5): one closed button in the /child header opens a drawer with the
// learner's own comfort controls. Nothing about settings sits on the question card.
// Mute voice is kept from r3/ui (user, 9 Dec), so the drawer has 4 controls.
import { Button, Dialog, DialogTrigger, Heading, Modal, ModalOverlay } from "react-aria-components";
import { t } from "../i18n";
import { useShell } from "./ShellContext";
import { Toggle } from "./Toggle";

// A speaker, so the two header buttons never share a glyph (Setup keeps the sliders).
const SoundIcon = () => (
  <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10ZM16 9a4 4 0 0 1 0 6" /></svg>
);

export function ComfortDrawer() {
  const { comfort, setComfort } = useShell();
  return (
    <DialogTrigger>
      <Button className="bar-button comfort-button"><SoundIcon /><span>{t("child.comfort")}</span></Button>
      <ModalOverlay className="scrim" isDismissable>
        <Modal className="drawer">
          <Dialog className="drawer-body" aria-labelledby="comfortTitle">
            {({ close }) => (
              <>
                <header className="sheet-head">
                  <Heading slot="title" id="comfortTitle">{t("child.comfort")}</Heading>
                  <Button className="quiet" onPress={close}>{t("ui.close")}</Button>
                </header>
                <p className="muted">{t("comfort.lead")}</p>
                <div className="toggle-list">
                  <Toggle id="mute" label={t("comfort.voice")} stateWord={t(comfort.mute ? "comfort.voiceMuted" : "comfort.voiceOn")}
                    isSelected={comfort.mute} onChange={(mute) => setComfort({ mute })} />
                  <Toggle id="slower" label={t("comfort.slower")}
                    stateWord={t(comfort.slower ? "comfort.speedSlow" : "comfort.speedNormal")}
                    isSelected={comfort.slower} onChange={(slower) => setComfort({ slower })} />
                  <Toggle id="theme" label={t("comfort.screen")}
                    stateWord={t(comfort.theme === "slate" ? "theme.slate" : "theme.paper")}
                    isSelected={comfort.theme === "slate"} onChange={(on) => setComfort({ theme: on ? "slate" : "paper" })} />
                  <Toggle id="still" label={t("comfort.motion")} stateWord={t(comfort.still ? "comfort.motionStill" : "comfort.motionNormal")}
                    isSelected={comfort.still} onChange={(still) => setComfort({ still })} />
                </div>
              </>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}
