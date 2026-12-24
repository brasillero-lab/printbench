# Glossary

The English column gives the community term used in discussion and references. The Portuguese column uses the interface label when one exists. Other entries give the Portuguese name of the concept.

## General

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| System | Sistema | A group of parts that fit together. |
| Part | Peça | What an editor generates. One part may export as several objects. |
| Model | Modelo configurável | A part configured to store a specific kind of item. |
| Object | Objeto | Each named solid inside the exported file. |
| Set | Conjunto | Several parts exported together. |
| Bed | Mesa | The usable print area in X and Y, with no height, brand or model. |
| Slicer | Fatiador | The program that turns the exported file into printer instructions. |
| Spec | Especificação | The official document that defines a system's dimensions for compatibility. |
| Nominal | Nominal | The exact dimension in the spec, with no clearance. |
| Clearance | Folga | Deliberate space between two mating parts. |
| Interference | Aperto | How much larger a part is than its opening so it stays in place. |
| Seating | Assentamento | The final position of a part resting on another. |
| Fit test | Teste de encaixe | A small part that checks clearances on the user's printer before printing the real part. |
| Split | Divisão | Cutting a part larger than the bed into smaller pieces. |
| Seam | Emenda | The line where two split pieces meet. |
| Connector | Conector | What joins the pieces at a seam. |

## Editor

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Preview | Prévia | The 3D part in the editor, at a coarser resolution than the exported file. |
| Geometry kernel | Motor de geometria | The library that builds every solid for the preview and the exported file. |
| Default | Padrão | The initial value of a field for the part or the current combination. |
| Draft | Rascunho | The unsaved state of the part, kept in the browser tab. |
| 3D mode | Modo do 3D | What a click does in the preview. |
| Overlay | Overlay | An interactive layer drawn over the preview. |
| Handle | Alça | A point the user drags in the preview to change a dimension. |
| Section plane | Plano de corte | A view-only cut of the preview that shows the inside of the part. |
| Export package | Pacote de exportação | The output form of an export. |

## Validation and export

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Diagnostic | Diagnóstico | A validation message with a severity. |
| Error | Erro | A diagnostic that blocks the preview and the export. |
| Warning | Aviso | A diagnostic that blocks only the scopes it explicitly names. |
| Info | Info | A diagnostic that shows the requested and effective values when they differ. |
| Repair | Correção | A suggested change that resolves a diagnostic. |
| Inactive option | Opção inativa | An option that exists in the current mode but has no effect now. |
| Unavailable option | Opção indisponível | An option that does not exist in the current mode. |
| Pending | Pendente | A part awaiting a resource, such as a font, before one or more required checks can finish. |
| Certification | Certificação | The final check of each object before download. |

## Gridfinity

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Unit | Unidade | The grid module in plan and in height. |
| Cell | Célula | One grid unit in plan. |
| Bin | Caixa | The container that seats on the baseplate or on another bin. |
| Baseplate | Base | The grid at the bottom of a drawer that receives the bins. |
| Foot | Pé | The underside of a bin, one per cell, that seats in a receptacle. |
| Subdivided feet | Subdivisão do pé | Feet smaller than a cell, for bins of fractional size. |
| Receptacle | Receptor | The negative profile that receives a foot. |
| Stacking lip | Borda de empilhamento (lip) | The rim on top of a bin where the bin above seats. |
| Floor | Piso | The inner bottom of a bin, above the feet. |
| Lite floor | Leve (pés ocos) | Hollow feet that use less material. |
| Recessed feet | Econômico | Feet with a recess underneath, 4 mm deep on whole feet and 3 mm on half feet. Both keep a 4 mm contact band, 45° slopes and the same interior. Available on bins, lids and the charger holder. |
| Cell groove | Canal entre células | A groove in the top of the charger holder that outlines each cell as a separate bin. |
| Bridged steps | Degraus | Thin steps in the ceiling of a recess, for printed layers up to 0.3 mm. They carry the edge of a hole above the recess without supports. |
| Solid bin | Sólido (sem cavidade) | A filled bin with no cavity, where items go into pockets. |
| Vase mode | Modo vaso | A bin printed as one continuous wall in the slicer's spiral mode. |
| Compartment | Compartimento | Each space in a bin separated by dividers. |
| Divider | Divisória fixa | An inner wall printed with the bin. |
| Removable divider | Divisória removível | A plate that slides in rails and lifts out of the bin. |
| Tall divider | Divisória alta | A divider or wall that rises above the rim. |
| Wall cutout | Recorte | A U-shaped opening at the top of a wall to reach the contents. |
| Pocket | Bolsão | A cavity shaped like an item. |
| Label tab | Etiqueta | A sloped tab at the top of a compartment for a name. |
| Scoop | Concha | A curved ramp at the front of a compartment to pick out small items with a finger. |
| Rounded floor | Fundo arredondado | A curved joint between the floor and the walls. |
| Patterns | Padrões | Repeated holes in the walls, floor or dividers. |
| Thumbscrew | Thumbscrew | A large finger-tightened screw that holds a bin to the baseplate. |
| Frame baseplate | Frame | A baseplate with only the grid of receptacles. |
| Weighted baseplate | Weighted | A baseplate with a solid floor and pockets for weights. |
| Lightweight baseplate | Base leve | A baseplate with voids in its floor to use less material. |
| Sizing mode | Por grade / Por gaveta | Sizing the baseplate by cell count or by the drawer interior. |
| Padding | Margens impressas | The solid strip that fills the gap between the grid and the drawer. |
| Lid | Tampa | A separate part that seats on a bin's stacking lip. |
| Sliding lid | Tampa deslizante | A lid that slides in guides inside the bin. |
| Drawers | Gaveteiro | A cabinet with drawers that hold bins. |

## openGrid

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Board | Placa | A wall panel with a grid of square holes. |
| Full / Lite | Full / Lite | The two board thicknesses. |
| Snap | Snap | A part that fits in a board hole and holds accessories. |
| Peg | Pino de borda | A part that joins two boards at their edges. |
| Edge slot | Encaixes nas bordas | The slot in a board's edge that receives a peg. |

## Pegboard

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Pegboard | Painel perfurado | A store-bought perforated panel. The app generates only the accessories for it. |
| Slot | Rasgo | Each capsule-shaped opening in the panel. |
| Tongue | Língua | The accessory bar that passes through a slot. |
| Foot | Pé | The tab behind the panel that holds the accessory. |
| Test piece | Corpo de prova | A fit test for the panel, either a single piece or a series. |

## Sofa

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Tray | Bandeja | The flat part with cutouts for cups. |
| Hinged flap | Aba articulada | A chain of bars that follows the sofa arm. |
| Bar | Ripa | Each rigid segment of the hinged flap. |
| Hinge | Dobradiça | The joint between bars, printed assembled. |
| Rail / groove | Trilho / Canal | The male and female joint between the tray and the hinged flap. |

## Furniture

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Furniture | Móveis | A category of standalone furniture parts that do not fit together as a system. |
| Drawer pull | Puxador de alça | A handle fixed to the drawer front with two screws. |
| Hole spacing | Distância entre furos | The centre-to-centre distance between the two screws. |
| Pilot hole | Pré-furo | A blind hole where the screw cuts its own thread. |
| Heat-set insert | Inserto metálico | A threaded metal bush pressed into the plastic with heat. |
| Substrate | Substrato | The drawer front that the screw passes through. The editor shows it only in the preview and never exports it. |
| Cable holder | Porta-cabos | A comb mounted with tape or two screws. |
| Channel diameter | Diâmetro do canal | The diameter of the round seat for a cable. |
| Entry width | Abertura de entrada | The narrowest gap between two fins on the way into the seat. |

## Letters

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Letters | Letras | A category of parts made of text. |
| Sign | Letreiro | A name or phrase as loose letters, on a plate or on a desk base. |
| Letter height | Altura das letras | The height of a flat capital. Tails and accents add to it. |
| Letter thickness | Espessura das letras | How far the letters stand out from the back or from the plate. |
| Contour plate | Placa que segue as letras | A plate whose outline is the text grown by a margin, always in one piece. |
| Bridge | Ponte | A bar the editor adds to tie a dot, an accent or a word to the rest. |
| Balloon | Balão | A finish that rounds the top of each stroke. |
| Desk sign | Letreiro de mesa | Letters standing on a base. It prints lying on its back. |
| Keychain | Chaveiro | A name raised on a backing with a hole for a split ring. |
| Backing | Fundo | The plate behind the letters of a keychain. |
| Ring | Argola | The round tab with the hole, and the metal ring that goes through it. |
