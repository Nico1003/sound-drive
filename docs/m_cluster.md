# M Kombi

Das digitale Kombiinstrument im Stil der BMW-M-Modelle für den iDrive 7 (MGU), selbst nachgezeichnet nach Formen,
Farben und Anordnung des Vorbilds (X6-M-Kombi). Kein BMW-Logo, keine M-Streifen, kein Bild aus dem Netz: Konturen,
Skalen, die eckige Ziffernschrift (`apps/m_cluster/mfont.js`) und die Symbole sind eigene Zeichnungen.

<p align="center">
  <img src="screens/m_cluster.png" alt="M Kombi im Stand: 0 km/h, Gang 1, Tank voll, 427 km, 11:52, +20,5 °C" width="100%">
  <img src="screens/m_cluster_drive.png" alt="M Kombi in Fahrt: 128 km/h, 3900 U/min, Gang 6" width="100%">
</p>

<sub>PC-Vorschau (`node kit/tools/m_cluster_preview.js`, Kit-Zeichenbefehle). Im Kombi zeichnet ein Shader dasselbe
mit Punktraster im Leuchtschweif; die durchsichtigen Bereiche zeigen dort BMWs eigenen Inhalt.</sub>

## Nachbau nach Messwerten (Stand 2.12.2026)

Formen und Lagen sind nicht geschätzt, sondern aus dem Nachtfoto des X6-M-Kombis per Pixelanalyse gemessen und in
`apps/m_cluster/meas.js` abgelegt: die Kontur beider Instrumente je Grad, die Doppellinie (5,5 px), die Unterkante,
die Lage jedes großen Teilstrichs, die Mitte jeder Skalenziffer, Tank- und Ölanzeige als Linienzüge, Zeigerlängen,
Band- und Glühprofile, Positionen der Infozeile. Teilstriche und Zeiger zeigen wie im Vorbild auf einen gemeinsamen
Zielpunkt (974, 370) statt auf den Mittelpunkt. Logos sind nicht nachgebaut, die Ziffern sind eine eigene Schrift.

**Kombi:** Der Shader nutzt dieselben Bausteine wie die Vorschau: statische Zeichnung, Band in voller Länge und Glühen in Ruhestellung werden einmal als Graustufen-Texturen vorberechnet (`fields.js`); je Bildpunkt gibt der Shader nur das Band bis zum Zeiger frei, zeichnet den Zeiger und blendet das Glühen im Stand ein. Tank und Öl sind kleine Bildebenen, die nur bei Wertänderung neu gehen.

## Was die App zeigt

Nachgezeichnet nach Referenzfotos des X6-M-Kombis (Tageslicht, volle Auflösung, beide Seiten):

- **Aufbau je Instrument:** helle Außenkontur mit dünner Innenlinie und grauem Steg (Doppelrand), darunter das
  Skalenband mit Schimmer (am Rand und unten/links heller, nach innen dunkel), innen eine schiefergraue
  Zifferblattfläche, die rechts schräg abschließt; Teilstriche hängen an der Innenlinie, die langen laufen grau aus
- **Ziffern** in einer eigenen breiten, eckigen Schrift mit runden Ecken und dunkler Kontur
- **Zeiger:** rote Leiste mit hellem Kern und Lichthof vom Rand bis zur Fläche; die Kontur leuchtet von 0 bis zum
  Zeiger rot; dahinter (und ein Stück davor) ein rotes **Punktraster-Glühen**, am Rand der Fläche am hellsten

- links der sechseckig angeschnittene Tachobogen 0–330 km/h, rechts der Drehzahlbogen 0–8 (×1000 U/min) mit
  gelb/rotem Bereich oben, beide mit weißer Kontur; die Skala läuft wie im Vorbild gleichmäßig entlang der Kontur
- rote Zeiger mit Leuchtschweif (Punktraster) und leuchtender Kontur von 0 bis zum Zeiger
- Digitaltempo und Gang groß in der Mitte (Zahl in D mit Gang-Symbol, sonst P / R / N), waagrechte Linien darunter
- Tank (0 – 1/2 – 1, roter Reservebereich) und Öltemperatur (50 / 100 / 150 °C, blau kalt, rot heiß) außen
- Infozeile: Reichweite, Uhrzeit (so wie das Kombi sie zeigt, mit Zeitzone), Außentemperatur, Straßenname (falls
  das Auto ihn meldet)
- auf dem Bildschirm des Head Units dieselbe Ansicht verkleinert, mit einer Statuszeile (zeigt das Kombi gerade die
  M-Anzeige, und wenn nicht, warum), dazu **Kombi an/aus** und **Testbild 10 s**

## Kann eine App das Kombi überhaupt bespielen? (geklärt vor dem Bau)

Ja, über das Store-Werkzeug **Cluster-Renderer** (`cluster-render`, robertnisipeanu/idrive-apps,
`native/cluster-render`; dasselbe, das „Maps on cluster“, Redlines HUD und Side View benutzen). Es ist der eine
RAMSES-Teilnehmer des Head Units, der Apps auf das Kombi und das HUD zeichnen lässt. Auf dem iDrive 7 bietet es
die Fläche **`panel`**: 1920 × 720, „das ganze Kombi, über den Rundinstrumenten“ (Slot 0x203). Die App braucht
Version **0.8.19** (Cut-outs, Textebenen). Das Werkzeug kommt aus Roberts Store-Katalog und wird **separat
installiert** (wie bei Side View); fehlt es oder ist es zu alt, sagt die Statuszeile der App das.

Was dabei mit BMWs eigenen Inhalten passiert (aus der Doku des Cluster-Renderers, nicht selbst im Auto gesehen):

- Die Ebenen der App liegen **über** BMWs Rundinstrumenten. Wo die App deckend zeichnet, sieht man BMWs Nadeln und
  Skalen nicht; wo sie durchsichtig ist, sieht man BMWs Inhalt darunter.
- **Warnungen:** Während einer Warnung oder bei offener Tür sperrt das Kombi selbst Gruppen von Slots und nimmt
  ihren Inhalt vom Bildschirm; die App kann das nicht verhindern.
- **Check-Control-Pop-ups** liegen dagegen nicht automatisch über der Fläche: eine deckende Fläche kann sie
  verdecken. Dafür gibt es **Cut-outs** (Fenster durch alle Ebenen des Renderers); auf einem G20 sah man ein
  Check-Control-Pop-up durch eine deckende Fläche.
- Solange `panel` gezeigt wird, nimmt das Kombi BMWs Medien-Widget (Slot 0x200) vom Bildschirm und bringt es
  zurück, sobald die Fläche weg ist.
- Gibt die App die Fläche frei (verborgen), gibt der Renderer sie nach rund 3 s frei, und BMWs Anzeige ist wieder
  vollständig da. **Wechsel per Knopf:** „Kombi an/aus“ in der App oder die Einstellung „M-Anzeige im Kombi“
  (Immer / Nur im Sport-Modus / Aus).
- Auf dem iDrive 8 gibt es `panel` nicht; die App ist darum nur für den iDrive 7 (`mguHmi: ID7`).

## Sicherheit: was nie verdeckt wird

Fest eingebaut, nicht abschaltbar:

1. **Freie Zonen.** Links (Standard 190 px, Kontrollleuchten), rechts (70 px) und die ganze Mitte zwischen den
   Instrumenten (x 930–1110: Check-Control, Hinweise, Karte) zeichnet die App nie. Zusätzlich setzt sie dort
   Cut-outs, so dass auch keine Ebene einer anderen App auf `panel` sie verdeckt. Ist der Straßenname an, endet die
   mittlere Zone über dem schmalen Straßenstreifen unten (y ab 622).
2. **Durchsichtig außerhalb der Instrumente** (Einstellung „Hintergrund“, Standard): deckend sind nur die beiden
   Instrumente, die kleinen Anzeigen und die Infozeile. Alles andere zeigt BMWs Inhalt.
3. **Neue Check-Control-Meldung → zurücktreten.** Die App liest `CheckControlMaster.basicList`; erscheint eine neue
   aktive Meldung (auch beim Start), gibt sie das Kombi für 30 s (einstellbar 10–120 s) ganz an BMW zurück.
4. **Nur echte Daten im Kombi.** Demo-Daten erscheinen nur auf dem Bildschirm des Head Units (mit Hinweis), nie im
   Kombi. Ohne Daten vom Auto, bei ausgeschaltetem Auto oder wenn bei laufendem Motor 2,5 s keine Drehzahl mehr
   kommt, tritt die App zurück, damit nie ein eingefrorener Wert stehen bleibt.
5. Unbekannter Tank- oder Ölwert: kein Zeiger (statt eines falschen bei 0).

**Was trotzdem verdeckt ist:** alles, was BMW innerhalb der beiden Rundinstrumente zeichnet (Nadeln, Skalen,
Digitaltempo, im Standard-Layout auch Assistenz-Anzeigen wie ACC-Wunschtempo oder Tempolimit, falls BMW sie dort
zeigt). Die App ersetzt diese Werte nur teilweise (Tempo, Drehzahl, Gang, Tank, Öl), nicht die Assistenz-Anzeigen.
Wo genau BMW beim 220d die Kontrollleuchten zeichnet, ist nicht vermessen: die Breiten der freien Zonen sind
einstellbar, und **Testbild 10 s** macht die ganze Fläche der App 10 s lang schwarz, so dass man im Stand sieht, was
sie abdeckt.

## Flüssig, ohne Ruckeln

- Das Auto meldet Drehzahl und Tempo nur 10–20× je Sekunde. Je Meldung schickt die App **eine Animation** je Zeiger
  an den Renderer des Kombis: von der Stelle, an der der Zeiger gerade steht, zum neuen Wert, so lang wie der
  (geglättete) Abstand der Meldungen. Der Renderer des Kombis spielt sie mit seiner eigenen Bildrate ab; je Bild
  schickt die App nichts.
- Statisches (Konturen, Skalen, Ziffern, Beschriftung) wird einmal als Graustufen-Maske je Seite hochgeladen
  (2 × 740 × 612 Byte). Der Shader (`apps/m_cluster/shader.js`) rechnet je Bildpunkt nur Zeiger, Schweif, leuchtende
  Kontur, Farbbereiche und Kleinanzeigen dazu.
- Zahlen sind Textebenen des Renderers: eine Änderung ist eine kurze Nachricht mit dem Text; das Tempo höchstens
  4× je Sekunde, sonst nur bei Änderung.
- Auf dem Bildschirm des Head Units: statische Teile als zwei Kit-Ebenen (unter und über dem Glühen, einmal), je Bild
  nur Glühen, Zeiger und Zahlen über den GPU-Renderer des Kits (am PC unter Node 8 rund 0,7 ms je Bild).
- Fallback „Zeigerbewegung: Direkt“: setzt die Zeiger je Meldung ohne Animation (falls die Animationen im Auto Probleme machen).

## Einstellungen

| Einstellung | Standard | |
|---|---|---|
| M-Anzeige im Kombi | Immer | Immer (wenn Daten kommen) / Nur im Sport-Modus / Aus |
| Drehzahlskala bis | 8 | 6, 7, 8 (×1000 U/min) |
| Roter Bereich ab | 7 | 4,5 … 7,5; gelb 500 U/min davor. Für den 220d passt z. B. Skala 6, rot ab 5 |
| Tankinhalt | 52 l | für die Tankanzeige aus dem Füllstand in Litern |
| Straßenname unten in der Mitte | an | nur, wenn das Auto einen meldet |
| Bei Check-Control zurücktreten für | 30 s | 10–120 s |
| Hintergrund außerhalb der Instrumente | durchsichtig | oder schwarz |
| Freie Zone links / rechts | 190 / 70 px | Kontrollleuchten |
| Zeigerbewegung | flüssig | oder direkt |
| Demo auf diesem Bildschirm | Auto | nur der Bildschirm des Head Units, nie das Kombi |

## Signale

Drehzahl `CDS.statusEngineSpeed2` (×0,25), Tempo `Vehicle2.statusCarSpeed2` (×0,015625), Öl
`CDS.statusEngineTemperature` (−48), Gang `VehicleInformation.statusGearboxDrive` / `DataPowerTrain2`,
Fahrzeugzustand `VehicleCondition`, Tank und Reichweite `KombiIF.statusRangeTankStatus`, Uhrzeit
`KombiIF.statusShowTimeDate`, Außentemperatur `EnvironmentalInformation.ExteriorTemperature` (×0,5 −40), Sport-Modus
`FES.statusFESVehicleDynamicSwitchHMI`, Check-Control `CheckControlMaster.basicList`, Straße
`Guidance.currentRoad` (Instanz `Main_Instance`).

## Im Auto noch ungetestet

Am PC geprüft: Geometrie, Schrift, Masken, Shader-Text, alle Befehle an den Cluster-Renderer (gegen eine Attrappe
seines Clients), die Sicherheitsregeln, Node 8 (WSL), der Shader per WebGL im Browser (kompiliert und zeichnet wie
erwartet) und die gepackte App im Head-Unit-Stub des Kits. **Nicht** geprüft, weil es nur im Auto geht:

- ob der Cluster-Renderer im G42 die Fläche `panel` überhaupt zeigt (README des Renderers: Fallback auf eine andere
  Szenen-ID, wenn das Kombi die ID nicht kennt) und ob sie über BMWs Instrumenten genau deckungsgleich liegt;
- ob der Shader auf der GPU des Kombis kompiliert (GLSL ES 1.00, `highp` mit Fallback) und schnell genug ist
  (zwei Effektebenen über je 740 × 612 px mit 60 Bildern/s);
- wie flüssig die Animationen wirken (Abstand der Meldungen, Ruckeln beim Neuaufbau des Animationssystems, das der
  Renderer auf dem iDrive 7 nach vielen ersetzten Animationen macht);
- wo BMW beim 220d die Kontrollleuchten und Check-Control zeichnet und ob die freien Zonen und Cut-outs reichen;
- ob `CheckControlMaster.basicList` im G42 neue Meldungen so meldet wie in DTC Scanner gesehen;
- Aufbau von `Guidance.currentRoad` (der Straßenname ist geraten aus dem ersten passenden Text; mit CarPlay ohne
  BMW-Navigation kommt vermutlich keiner);
- Tankinhalt in Litern beim G42 und Uhrzeit aus `statusShowTimeDate`;
- die eingebaute Prüfung „Drehzahl kommt nicht mehr“ (könnte bei sehr ruhigem Leerlauf fälschlich zurücktreten,
  falls das Auto die Drehzahl nur bei Änderung meldet).

Erster Test im Stand: App öffnen, Statuszeile lesen, **Testbild 10 s** drücken und schauen, was die App abdeckt;
dann eine Tür öffnen (Check-Control) und prüfen, dass BMWs Meldung zu sehen ist.

## Für Entwickler

| Datei | Inhalt |
|---|---|
| `apps/m_cluster/geometry.js` | Geometrie: Kontur, Skala entlang der Kontur, kleine Anzeigen, Positionen, freie Zonen |
| `apps/m_cluster/art.js` | statische Teile (einmal): Graustufen-Masken fürs Kombi, farbige Ebene für Bildschirm und Vorschau |
| `apps/m_cluster/mfont.js` | eigene eckige Ziffernschrift, Atlas für die Textebenen des Kombis |
| `apps/m_cluster/glow.js` | Formel des Punktraster-Glühens (gleich für Vorschau und Shader) |
| `apps/m_cluster/shader.js` | Fragment-Shader je Seite, Uniforms, WebGL-Prüfseite |
| `apps/m_cluster/view.js` | bewegte Teile mit Kit-Befehlen (Bildschirm des Head Units, PC-Vorschau) |
| `apps/m_cluster/cluster.js` | Anbindung an den Cluster-Renderer: Ebenen, Animationen, Texte, Cut-outs, Status |
| `apps/m_cluster/main.js` | Signale, Sicherheitsregeln, Bildschirm |
| `kit/tools/test_m_cluster.js` | Kurztest (unter 2 s, auch in `test_quick.js`) |
| `kit/tools/m_cluster_sim.js` | Test-Simulator am PC: Regler für alle Werte, abspielbare Testfahrt und Vollgas-Sweep (`node kit/tools/m_cluster_sim.js`, dann http://localhost:8792) |
| `kit/tools/m_cluster_preview.js` | PC-Vorschau als PNG (`--drive`, `--cid`, `--zones`), `--webgl x.html` führt die echten Shader im Browser aus |
