# ChalkLee 文档格式

`.chalklee` 是 ChalkLee 可编辑文档的原生格式：一个 ZIP 容器，容器格式版本为 `0.1`，其中的文档结构版本为 `chalklee/0.3`。两个版本相互独立，新内容按[兼容与演进](#兼容与演进)的规则加入，不改版本号。

字段的规范定义见[文档 Schema](../packages/format/schema/document.schema.json)和[清单 Schema](../packages/format/schema/manifest.schema.json)，本文说明它们的结构和规则。

## 文件结构

```text
example.chalklee
├─ mimetype
├─ manifest.json
├─ document.json
└─ assets/
   └─ ...
```

- `mimetype` 的内容固定为 `application/vnd.chalklee+zip`，不压缩存储。
- `manifest.json` 标识文档，并列出打包的资源及其相对路径、字节长度和 SHA-256 摘要；读取方必须理解的新能力列在可选的 `requires` 中。
- `document.json` 保存可编辑的内容树、文档样式和可选的来源记录。
- 文档带有资源时才有 `assets/`。资源路径必须位于 `assets/` 之下，不能包含 `..` 段或反斜杠。
- 图片通过 `assetId` 引用打包的资源；内容节点中不保存文件系统的绝对路径或 Base64 data URL。ChalkLee 保存时去掉没有被引用的资源，资源不能用来存放文档之外的数据。

读取时检查声明的版本、文档标识、资源路径、长度和摘要，版本不受支持、`requires` 中有不认识的能力或归档损坏时报错。语义校验还检查节点 ID 是否唯一，以及对资源、样式和来源锚点的引用是否有效。实现见[归档读写](../packages/format/src/archive.ts)和[语义校验](../packages/format/src/validate.ts)。

## 内容与标识

普通的文档块和题目等语义容器共用同一棵内容树。文字、公式、表格和图片都是可编辑内容，渲染出的 HTML 不作为保存的依据。脚本等可执行内容不是合法节点。

块和语义区域都有在文档内唯一的稳定 ID，`answerLines` 中的各行可以省略。移动题目时保留 ID；复制题目时为它及其子节点生成新 ID，重新映射内部引用，并可以复用文档内不可变的资源。

题号与题干文字分开保存，支持 `auto`、`fixed` 和 `none`。无论是否显示题号，每道题都占一个序号；题组的小题从 1 起编号。题组也可以用 `continue`：题组本身不显示、也不占题号，它的小题沿用全卷的题号，写法与全卷题目相同，例如阅读材料的小题接着前面的题目编号。普通题目把 `continue` 当作 `auto`。

`number` 可以带 `start`（正整数），从这道题起重新编号，例如第二节的第一道题写 `{ "mode": "auto", "start": 1 }`，这一节就编为 1、2、3……，直到下一道带 `start` 的题。它重新开始的是这道题所在的那一种编号：普通题是全卷的题号，例题、练习等种类是这一种自己的编号（例1）；题组为 `continue` 时，从第一道小题重新编起。题组的小题、由框命名的题和 `sub` 写法（变式1-1）的题不使用 `start`。用到 `start` 的文件在清单的 `requires` 中写 `question-number-start`。

光标位置、选区、菜单、侧栏、缩放、滚动和临时识别状态都不是文档内容。隐藏答案或解析不会删除它们的内容。原稿仍是工作区中的独立文件，来源记录不嵌入完整原稿，也不与原稿实时同步。

## 文档结构

题目可以没有选项、答案和解析。主要的结构规则：

- 题目一定有富文本题干；选项、答案和解析可选，各至多一个，并按此顺序排列。
- 题组一定有材料和小题列表，可以有一组共用的选项，以及题组级的答案和解析。
- 拆分出的小题可以通过 `attrs.sourceBlankId` 引用材料中的行内空。
- 空可以带显示用的 `attrs.label`，与它的稳定 ID 和答案无关。
- 空默认是一条填空线；`attrs.shape` 为 `box` 或 `circle` 时是一个方框或圆圈，大小约为一个汉字，用于小学卷的“□+□=□”“10 ○ 9”。方框和圆圈不按 `widthPt` 加宽，写进去的文字超出时随之变宽。
- 标题的间距和行高是明确保存的文档属性。
- 顶层段落的 `attrs.separateFromQuestion: true` 表示该段按普通正文分页，自动识别下一题的题前说明时在这里停止。它不指定页码或强制分页，段落写满后仍可跨页。省略或为 `false` 时照常识别题前说明。
- 有序列表段落可以用正整数 `attrs.listStart` 开始或重新开始编号，例如从 21 开始。后面相邻的列表项省略它，接着编号；遇到非列表段落时这一段编号结束。列表编号与题号无关，只在所在的语义区域内计数。
- 表格可以为每个逻辑列保存一个以磅为单位的宽度，在屏幕、打印、PDF 和 Word 中各列按这些宽度的比例分配表格宽度；省略时按内容决定列宽。
- 框（`box`）可以包含段落、独立公式、表格、图片、图形、答题线、题目和题组。框只出现在顶层，因此不能嵌套，题目里也不能放框。框里的题目与全文一起编号，其他方面与普通题目相同，详见[框](#框)。
- 分隔线（`type: "divider"`，只有 `attrs.id`）是横跨正文宽度的细线，用来分隔正文的各个部分。它只出现在顶层，在屏幕、打印、PDF 和 Word 中显示相同。
- 图形（`type: "graphic"`）是用 SVG 画的图，如封面、横幅、知识结构图或动画讲解。它可以放在正文和框中，也可以放在题目的题干、材料、选项、答案或解析中。`attrs.svg` 是一个完整的 `<svg>`，根元素必须有 `viewBox`；图形宽度为正文宽度的 `widthPercent`（10–100，默认 100），并保持 viewBox 的比例。`printSvg` 是打印、PDF 和 Word 显示的版本，例如动画的最后一帧；没有它时显示去掉动画后的初始画面。`textAlign`、`alt` 和 `caption` 可选。图形只作为图片显示：SVG 自带的 SMIL 和 CSS 动画在屏幕上播放；脚本、事件属性、`foreignObject`、嵌入页面、`@import` 以及对图形之外任何内容的引用（`data:image/…` 图片和 `#id` 片段除外）都会被拒绝。`svg` 和 `printSvg` 合计最多 200,000 个字符。Word 中以图片形式插入打印版本。

语义校验会拒绝重复的 ID、缺失的资源或样式、重复的选项标号、错误的区域顺序，以及 `sourceBlankId` 指向的节点不是空的情况。

### 知识

讲义中的考点讲解、方法总结、定义等讲解内容可以像题目一样在题库中搜到、插进别的文档，称为知识。一条知识是一个带 `attrs.kind` 的框（`box`），`kind` 写它是哪一种，如“知识要点”“方法”“注意”“记忆口诀”。有了 `kind` 就是知识，不论长短，也不论印不印名称；标题留在框外面，装着题目的框不算。“学习目标”“说明”这类讲这节课、这份卷子本身的框同样可以有 `kind`，但属于正文，不进题库：名称中含有目标、课标、考纲、要求、重难点（也写作“重点难点”“重点与难点”）、考情、学情、说明、导语、引文、导读、寄语的都是。

`attrs.knowledge` 补充说明一条知识，是一个对象，各项都可选：

只用在下文按标记找知识的文档中，是这条知识最后一块的 ID，须是它后面的顶层节点。省略时，或指向的节点已不在后面时，知识到下一道题、下一处标记或同级及更高级的标题为止；从段落或框开始的到下一个标题为止。知识不包括题目和含题目的框。
- `title`：这条知识讲什么（最多 40 个字符），在标题本身说不清时写，如“带电粒子在磁场中的运动”。省略时用框上与种类不同的名称、它上面的标题或第一段的文字。
- `tags`：它讲的知识点（最多 6 个），用题目标签的名称。省略时取它后面题目的标签。其中的年级标签（如“八年级”“初二”）不算知识点，与题目的年级标签一样表示它适用的年级；只有年级标签时，知识点仍取它后面题目的标签。没有年级标签时，它的年级与文档相同。
- `removed: true`：老师把这个框移出了题库，文档里的内容和样子不变。只用于带 `kind` 的框。

ChalkLee 0.6 及之前的文档没有 `kind`，仍按原来的办法找知识：`metadata.knowledgeMarked: true` 的文档，顶层的标题、段落或框带 `attrs.knowledge` 表示一条知识从这里开始，到 `lastBlockId` 为止；没有 `knowledgeMarked` 的文档按标题和题目识别，其中的 `knowledge` 不起作用。这样找到的知识和带 `kind` 的框一起列出，框里的内容不重复计算；应用不为此改写文档。新建的文档写 `knowledgeMarked: true`，它的知识只有带 `kind` 的框。题目里的段落不带 `knowledge`。ChalkLee 0.3 及更早版本保存文件时会去掉 `knowledgeMarked` 和 `knowledge`。

## 题目结构

```text
question                        题目
├─ questionStem                 题干，必有
├─ optionGroup                  选项，可选
├─ answerLines                  选项下供学生书写的行，可选
├─ questionAnswer               答案，可选
└─ questionAnalysis             解析，可选

questionGroup                   题组
├─ questionMaterial             材料，必有
├─ optionGroup                  题组共用的选项，可选
├─ subQuestionList              小题列表，必有
│  ├─ question                  小题，至少一道
│  └─ questionMaterial          补充题干，可按原文顺序穿插多次
├─ questionAnswer               答案，可选
└─ questionAnalysis             解析，可选
```

题目和题组直接包含的每个可选区域至多出现一次，语义校验检查它们的顺序。

小题列表按卷面顺序保存。例如，第一问结束后补充条件，再接第二问，列表中依次是 `question`、`questionMaterial`、`question`。补充题干可以在列表开头或末尾，内容格式与题组开头的材料相同，不编号，不占用答案或解析的序号。小题并排时，补充题干独占整行，下一问从第一栏开始，题组开头的材料单独成行。含有补充题干的文件在清单的 `requires` 中声明 `interleaved-material`，不认识这一项的旧版本会提示更新。

供学生书写的行（`answerLines`）通常在题干末尾，画横线或留空白。带选项的题，学生写演算过程的地方在选项下方，这时这些行是题目的一部分，紧接在选项后面。用到这种写法的文件在清单中写 `"requires": ["answer-space-after-options"]`，不认识这一项的旧版本会提示更新 ChalkLee 后再打开。

小题列表可以带 `attrs.columns`（2、3 或 4），表示小题并排、每行几个：各栏等宽、左边对齐，每个小题的留白在它自己下面。省略时每行一个。有小题比一栏还宽而其他小题较短时，各栏按内容长短分配宽度，间距相同，最窄的一栏不小于等宽时的六成。这样仍排不下，或三、四栏里有小题超过三行时，显示、打印和导出 Word 会减少每行的个数，文件中的值不变。信息匹配等共用选项的题组不用这一项。

并排时小题列表还可以带 `attrs.besideStem: true`，表示第一行小题接在题干后面，写在同一行（如“计算：（1）…（2）…”）：题干以外的宽度分给各栏，后面几行与第一行左边对齐。题干只有一段短文字时才起作用；题干占去的宽度超过四成，余下的宽度排不下 `columns` 个小题，或同行会让小题多占一行时，题干单独占一行，文件中的值不变。省略时题干单独占一行。

题目和题组可以带 `attrs.difficulty`，由易到难为 `easy`（易）、`fairly-easy`（较易）、`medium`（中档）、`hard`（较难）、`very-hard`（难），省略表示未设置难度。

题型是 `attrs.typeName`，即老师说的名称，如“实验探究题”“单词拼写”“多选题”，最多 20 个字。省略时取所在大题标题中的题型（如“三、实验探究题（共 20 分）”），标题中没有题型时按题目结构确定：有选项为单选题或多选题，有填空为填空题，其余为解答题；英语的题组按材料中的空和选项分为完形填空、七选五、语法填空、信息匹配和阅读理解，其他学科的题组为综合题。结构看不出的题型（判断题、作文等）写在 `typeName` 中。作文、书面表达等不计入缺答案，多选题的答案可以选几个字母。

初中、高中分单选题和多选题的学科，只写“选择题”时由 ChalkLee 分清是哪一种，依次看题干中的“（多选）”等标记和答案是不是几个字母，大题标题或标题下的说明（“只有一项符合题目要求”“有多项符合题目要求”，或“第1～7题……第8～10题……”按题号分别说明），最后看答案的一个字母；都看不出时仍是选择题，题库算作没标题型。生成文档时直接写“单选题”或“多选题”最可靠。英语统一为单项选择，小学各科统一为选择题。

题目和题组可以带 `attrs.category`，是这道题的种类，按第几类记（1 至 20 的整数）：省略或 `1` 是普通题，用全卷的题号；`2` 默认是例题，印作例1，`3` 默认是练习，印作练习1。每一种的名称、题号写法和外框由样式表定，见[段落样式与题目种类](#段落样式与题目种类)。

题目和题组可以带 `attrs.ownLook`，是只有这道题才有的样子，没写的项跟着它的种类：`boxStyleRef` 是它的外框（`appearance.boxStyles` 中的样式名，`""` 为不画框）；`numberLook` 是题号画成的样子，写法与样式表相同，另有 `none` 为文字；`color`、`labelColor` 是数字和前缀的颜色；`brackets` 是否加【】；`spaceBeforePt` 是它前面的空；`text` 是它的文字（字体、字号、加粗、斜体、下划线、字色、行距，写法与框样式的 `text` 相同），盖过种类和题干、选项等各部分的设置，答案和解析另有颜色的仍用自己的颜色。整个种类或模板改了，写在这里的项不变。题目插进别的文档时去掉这一项。小题没有。

题目和题组可以带 `attrs.note`，是老师给这道题写的备注（纯文字，最多 2000 个字符），如“3 班错得多，讲评时多讲符号”。它跟着文档中的这一份题，不算题目内容；显示在题目下方，打印和导出时由老师选择是否包含，学生版不包含。没有备注时省略，不写空字符串。ChalkLee 0.3 及更早版本保存文件时会去掉这个属性。

整道题和题组的年份、年级用 `attrs.tags` 中的年份、年级标签指定，如“2024年”“九年级”。选择“未设置”会移除对应的标签，写入 `attrs.yearUnset: true` 或 `attrs.gradeUnset: true`，该项不再从题目出处或文档取值。选回自动或指定具体值后删除对应标记。其他标签不受影响。

文档的 `metadata.region` 和整道题或题组的 `attrs.region` 保存手动设置的考试地区，用省份简称或“省份/城市”，如 `北京`、`浙江`、`浙江/杭州`。直辖市只写一级。空字符串表示“未设置”，即使出处或文件名中有地区也保留空值。选回自动时删除对应字段。读取旧文档时尊重已有的值。小题跟随题组。地区用于题库筛选，不印在题面上。

组卷、收录或合并拆分时，若仅凭出处无法还原原卷地区，可在 `metadata.regionSource` 或 `attrs.regionSource` 保存依据。例如 `{"from":"folder","region":"浙江/杭州"}` 表示原卷所在的文件夹指明了城市。`from` 可取 `setting`（原卷设置）、`citation`（出处）、`heading`（标题或开头）、`file`（文件名）或 `folder`（文件夹）。`region` 为地区字符串或 `null`。后者表示全国卷、跨省联考等没有单一地区的来源，不能继承新文档或文件夹的地区。旧题的 `attrs.nonRegional: true` 仍按此规则读取。

如果自动简写的出处会导致误判，`regionSource.citation` 记录这段简写。例如“吉林市”简写为“吉林”时，仍可保留 `吉林/吉林`。改成能识别的新出处后，按新出处判断。手选地区始终优先。普通来源不明的题省略 `regionSource`，跟随当前文档。合并或拆分后，若原文件名会干扰这一判断，可用 `attrs.regionSource: "document"` 让题目在没有独立出处时跟随整卷。再次转移题目时读取当时的整卷地区。

题目和题组可以带 `attrs.citation`，是这道题的出处，如“2018 蛟川二模”（纯文字，最多 40 个字符，不带括号），印在题号后面，写作“1.（2018 蛟川二模）”。只有文档中的大题和题组才有，小题没有；它跟着文档中的这一份题，不算题目内容。`appearance.hideCitations: true` 时保留出处但不显示、不打印、不导出。省略 `attrs.citation` 时默认继承文档出处，继承的文字不印在原卷上。空字符串表示此题明确留空，复制和组卷后也不继承新文档的出处。ChalkLee 0.3 及更早版本保存文件时会去掉这两项。

题目和题组还可以带 `attrs.title`，是这道题自己的小标题（纯文字最多 40 个字符，可含[行内公式](#标题中的公式)），如“整体代入求值”。题目所在的种类画外框时，它印在框上的题号后面，写作“例1　整体代入求值”，普通题的框上只印小标题；这一种不画外框时不显示。没有小标题时省略。

学生版和其他不印答案解析的文档，会在没有 `answerLines` 的解答题题干末尾自动留出书写的行，供学生作答。这些行只在显示、打印和导出时出现，不存进文件；老师写过字、拖动过高度或改过行数、行距的会存为这道题自己的。自动留出的行整份文档用同一种样式：老师在其中任意一处打开或关闭画横线时，记为 `appearance.answerSpaceStyle`（`"lines"` 或 `"blank"`）；省略时照文档里多数 `answerLines` 的样式，没有或两种一样多时，语文、英语、历史、地理、道德与法治、思想政治用横线，其他学科用空白。`appearance.answerSpaceAmount` 是自动留出多少：`"less"` 比估算的少，`"more"` 比估算的多；省略时照估算，不认识这一项的版本照估算留。老师删掉自动留出的行后，这道题带 `attrs.answerSpace: "none"`，以后不再自动留。没有删除时省略。ChalkLee 0.3 及更早版本保存文件时会去掉这个属性。

题目、题组和小题下方的留白，是最后的 `answerLines` 加上它下面的空白，老师在卷面上拖动调整高度。空白的高度单位为磅，0 至 1500，记在题目上，省略为没有：

- `attrs.roomPt`：学生版和其他不在题后印答案解析的文档中，题目下方的空白。
- `attrs.solvedRoomPt`：答案解析印在题后的文档中，答案解析下方的空白。省略 `roomPt` 时，学生版的留白连同 `answerLines` 至少也有这么高，原来更高的不变；写了 `roomPt`（包括 `0`）就按 `roomPt`。

空白加在题间距之外，到页底为止，超出的部分不延续到下一页。`answerLines` 的 `attrs.fill: true` 表示横线画满整块留白，拖动高度时行数跟着变；省略时行数固定，拖动只改变下面的空白。题目插进别的文档时去掉 `roomPt` 和 `solvedRoomPt`。不认识这几项的版本照常打开，只是不显示这些空白。

`appearance.showDifficulty: true` 时，题号后面印出这道题的难度（`attrs.difficulty`），易一颗★到难五颗★，在出处前面，写作“1.★★★（2018 蛟川二模）”；只有文档中的大题和题组印，没有难度的题不印。省略时不印。ChalkLee 0.3 及更早版本保存文件时会去掉这一项。

`appearance.pictureAlign` 是老师给全文图片选的位置（`left`、`center` 或 `right`）：单独成行的图片和图片行都写上同样的 `textAlign`，以后插入的也一样；文字绕排、并排、拖动过位置的和选项、表格里的图不变。`appearance.tableAlign` 同样是全文表格的位置，每张表格写上对应的 `attrs.align`。省略时各按自己的对齐或模板摆放。这两项只记老师的选择，显示时仍看每张图、每张表格自己的对齐，不认识它们的版本照常显示。

`appearance.tableStyle` 是表格的样子，单独设过的表格用自己的 `table.attrs.style`（写法相同，整个取代全文的），不画线的表格（`borderless`）不受影响：`look` 为 `grid`（网格，省略时）、`threeLine`（三线表：上下粗线、表头下细线，没有竖线）、`header`（表头印在它颜色的浅底上）、`stripes`（只有横线，隔行浅底）或 `frame`（粗外框、细内线）；`filled` 为 `true` 时 `header` 和 `stripes` 的表头改为白字印在颜色本身上，`ruled` 为 `true` 时 `threeLine` 的各行之间加细线；`header` 是表头在哪：`row` 首行（省略时）、`column` 首列、`both` 首行和首列或 `none` 没有；`color` 是颜色，省略时网格、三线和外框为近黑色，其余用模板的主色；`headerFill` 是表头的底色，哪一种样子都可以有，底色深时表头的字印白色；`lineWidthPt` 是线的粗细，0.25 到 6 磅，省略时为 0.75 磅，粗线按比例加粗；`cellPaddingPt` 是格内文字上下的留白，0 到 24 磅，省略时为 3.75 磅，左右各再多 1.5 磅；`outline: false` 用于 `grid` 和 `header`，不画最外一圈线，只留格子之间的线；`headerWords` 是表头的字，可设 `fontFamilies`、`fontSizePt`、`fontWeight`、`color`，省略的一项照 `look`；`cellAlign` 为 `header` 时表头的字居中，为 `all` 时全部居中，自己有 `textAlign` 的段落照自己的，省略时靠左。不认识这一项的版本照网格画。

`appearance.citationStyle` 是题号后出处的样子：`look` 为 `paren`（（2018 蛟川二模），省略时）、`bracket`（【2018 蛟川二模】）、`small`（括号里的小一号灰字）、`tag`（字印在它颜色的浅色小块上）或 `outline`（细线圆角框）；`color` 是颜色，省略时括号跟正文同色，小字为灰色，小块和细框用模板的主色。不认识这一项的版本照圆括号印。

`appearance.difficultyStyle` 是印出难度的样子：`look` 为 `stars`（★★★，省略时）、`rated`（满五颗，★★★☆☆）、`dots`（●●●○○）、`meter`（五格的色条，填到它的难度）、`words`（〔中档〕，易、较易、中档、较难、难）或 `tag`（同样的字印在小色块上）；`color` 是颜色，省略时星号、圆点、色条和文字跟正文同色，色块用模板的主色；`colorBy` 为 `level` 时按难度着色，易蓝、较易绿、中档金、较难橙、难红，不用 `color`。不认识这一项的版本照星号印。

`appearance.answerBracket` 是选择题和判断题的作答括号“（　　）”印在哪里：`right` 印在括号所在那一段末行的右边缘，放不下时另起一行；`beforeNumber` 印在题号前，写作“（　　）1.”。省略时照题干里写的印在题干后。题干的文字不变，括号仍写在题干末尾，只有印出的位置不同；句子中间的括号不移动。`beforeNumber` 时，题干没有写括号的选择题和判断题也在题号前印一个，题干里用横线代替括号的中文题除外；`right` 不给没有括号的题添加。不认识这一项的版本照题干里写的印。

`appearance.answerBracketWidth` 是这些作答括号里留几个字宽，1 到 8，可以是小数，三个位置都适用，题干里写的空格不变。省略时按题干里各自写的空格，`beforeNumber` 为 2 个字宽。一道题里有几个空括号时不套用，仍照写的印。

题目以外的空可以在 `attrs.answer` 中带自己的答案，即这条线挖去的完整文字和行内公式。公式写在 `$…$` 中。含有美元符号或公式时，普通文字中的 `$` 和 `\` 分别写成 `\$` 和 `\\`。没有美元符号或公式时，普通文字按原样保存。例如知识梳理里的“函数的三要素是 ____、对应关系和值域”，教师版在线上用红字印出“定义域”，学生版只印空线。题目里的空不印 `attrs.answer`，答案照常写在题目的答案中。

`appearance.solutionLabels` 是答案和解析前面印的字，`answer` 和 `analysis` 各 1 到 8 个字，如 `{ "analysis": "解：" }`；省略的一项印“答案”“解析”，文档的 CSS 自己写了标签文字时印它写的。标签的样子不变，只换文字。`words` 是标签的字，可设 `fontFamilies`、`fontSizePt`、`fontWeight`、`italic`、`color`，写法同标题编号，省略的一项照答案解析的样式。`place: "number"` 把标签印在题号下方，答案和解析的文字与题干对齐；`place: "close"` 也印在题号下方，文字紧跟在标签后面，后几行与它对齐；省略时标签与题干对齐，文字接在后面。不认识这一项的版本照“答案”“解析”印。

`appearance.mathFont` 为 `"text"` 时，公式里的字母和数字用正文的英文字体；省略时用公式自己的字体。根号、括号等符号不变。

`appearance.mathLine` 为 `"text"` 时，公式不比文字高的行与没有公式的行一样高；省略时公式上下各留 0.12 字高。分式、矩阵等高的公式两种写法都留。

`appearance.answersInStem` 存在时，印答案的卷面把答案填进题中：选择题、判断题的答案是字母或 √、× 时印在作答括号里，填空题的答案份数与题干里的横线数相同时，每份印在一条横线上。优先按段落、分号或两个以上空格分开。也可用从 1 开始的连续序号，如 (1)、(2) 或 ①、②，每项都要有内容。保留图（1）和 f(2) 等答案自身的括号。无法分清或一份太长时，答案仍印在题下。`color` 是这些答案的颜色，省略时为红色 `#E5484D`；`fontWeight: "normal"` 时不加粗。已经填进题中的答案不再印在题下，解析照常。题干和答案的内容都不改。学生版和答案印在文档末尾时不填。

`appearance.subquestionSolutions` 为 `each` 时，题组里各小题的答案和解析印在各自小题的下方，小题并排时也在自己那一栏里；省略时一起印在大题末尾。答案和解析始终存放在各自的小题里，只有印出的位置不同。

答案和解析可以带 `attrs.origin: "ai"`，表示这段内容由 ChalkLee AI 或外部 AI 应用写的，老师还没有核对；界面、打印和导出的标签写作“答案（AI）”“解析（AI）”。老师核对后去掉这个属性。

## 文字格式

文字节点用 `marks` 记格式：`bold`、`italic`、`underline`、`strike`、`superscript`、`subscript`，字体、字号、颜色和底色写在 `textStyle` 里，链接用 `link`。

```json
{ "type": "text", "text": "绝", "marks": [{ "type": "textStyle", "attrs": { "emphasis": "dot" } }] },
{ "type": "text", "text": "会当凌绝顶", "marks": [{ "type": "underline", "attrs": { "style": "wavy" } }] }
```

- 着重号：`textStyle` 的 `emphasis: "dot"`，每个字下面加一个点。
- 波浪线：`underline` 的 `style: "wavy"`，不写是直线。

这两项和直的下划线一样，是题目要问的内容（“解释加点的词”“翻译画波浪线的句子”），不算排版：字体、字号、颜色随文档统一时它们留下，比较两道题是否相同时也算在内。0.6.0 及更早的版本把波浪线显示成直线、把加点的字显示成普通文字；从 0.4.0 起，保存时原样留着。

## 图片

块级图片为 `image`，段落内的图片为 `imageInline`，两者共用以下属性：

| 属性 | 含义 |
| --- | --- |
| `assetId` | 必填，引用清单中的资源 |
| `widthPt`、`heightPt` | 显示尺寸，单位为磅 |
| `alt`、`caption` | 替代文字和图注 |
| `textAlign` | `left`、`center` 或 `right` |
| `spaceBeforePt`、`spaceAfterPt` | 前后间距，单位为磅 |
| `layout` | 块级图片的排列方式：`block`、`wrap-left` 或 `wrap-right`，省略时为 `block` |
| `insetPt` | 块级图片从对齐侧向栏内移动的距离，单位为磅。环绕时由 `layout` 决定方向，单独一行时由 `textAlign` 决定方向，居中时忽略 |
| `offsetYPt` | 块级图片从排版起点向下移动的距离，单位为磅。环绕时图片上方仍可排文字 |
| `freeFloat` | 为 `true` 时，环绕图片可以伸出所在区域，排到选项、答案解析和后面题目的旁边，这些文字绕开图片。图片仍属于原来的区域，`offsetYPt` 从它在区域中的位置量起。旧版本把它当作区域里的普通环绕图片 |
| `besideQuestionId` | `freeFloat` 图片往上放到上一题旁边时，上一题的 `id`。图片从上一题的顶端画起，`offsetYPt` 从那里量起，仍属于原来的区域；两题之间插进别的内容后，图片回到原来的区域。旧版本把它画在原来的区域里 |
| `pictureAnchor` | 单栏卷面上 `freeFloat` 图片的摆放位置。优先于 `offsetYPt` 和 `insetPt`，字段见下文 |
| `studentAnchor` | 常规位置所依附的答案或解析隐藏时，另行调整后记住的学生版位置，结构同 `pictureAnchor` |
| `imagePairId` | 并排成一行的共用标识：前后相连的 2～4 道题各一张图，排在最后一题的选项之后，各张图仍属于自己的题目 |
| `svgText` | 可编辑的图中文字和公式，按 SVG 中的出现顺序排列，见下文 |
| `redraw` | 重画的图，见下文 |

### 图中文字和公式

当 `assetId` 引用静态 SVG 资源时，可以用 `svgText` 保存这一次放置的文字和公式。原图仍单独保存在资源里。同一张图在题干和解析中各用一次时，两处可以分别修改。`svgText` 为非空数组，例如 `["点 A", {"latex":"x^{2}"}, "点 B"]`。清单的 `requires` 包含 `image-text`。

- 普通文字对应 `text` 或 `tspan` 内的非空白文本节点，保留原来的空格。定义、剪裁路径、蒙版、图案、标记和可复用符号中的文字不计入。
- 整个公式占一项。原图用 `<g data-chalklee-math="x^{2}" data-chalklee-box="12 16 10 5 #202020">…</g>` 包住原有字形和路径。第一项属性是经 XML 转义的 LaTeX，第二项是用空格隔开的字号、宽度、基线上方高度、基线下方高度和颜色。尺寸使用组内坐标，基线起点是原点。组内的字形不重复计入文字。
- 数组项的数量和种类必须与原图一致。清空文字用空字符串，清空公式用 `{"latex":""}`，保留位置。省略数组时按普通图片显示。使用重画结果时优先显示 `redraw`，切回原图时继续应用 `svgText`。
- 用 `chalkLeeSvgText` 读取原图各项，用 `chalkLeeSvgWithText` 应用修改。原值不变时沿用原字形和路径。第三个参数可提供受信任的公式排版函数，缺少排版结果时显示转义后的公式源码。接口不会执行图片中的脚本。

### 重画和自由摆放

模糊的题图可以重画。`assetId` 始终引用原图，`redraw` 保存重画结果：`tikz` 是画图用的 TikZ 代码，`svg` 是画好的图，`fontSizePt` 是画图时的正文字号（5–30，默认 10.5），`lineScale` 是画图时线宽相对 `tikz` 的倍数，`spacingScale` 是虚线段长和填充花纹间距的倍数（都是 0.05–50，默认 1），以后修改时沿用。有 `redraw` 时，显示、打印、PDF 和 Word 都用 `svg`；去掉 `redraw` 就恢复原图。`svg` 的规则与图形的 SVG 相同，根元素必须有 `viewBox`、`width` 和 `height`，宽高等于原图的像素尺寸，图在其中居中，所以重画后的图与原图占同样的位置；两项合计最多 200K 字符。引擎升级后，已保存的 `svg` 不变。

自由摆放时，`pictureAnchor` 和 `studentAnchor` 各自记录以下字段。

- `side` 取 `left`、`right` 或 `center`。`insetPt` 是距对应一侧的距离，单位为磅，非负，居中时忽略。
- `blockId` 可指向文档中任意一页的段落、题目、选项组、小题、答案或解析等。省略时从所属题目、题组或正文图片的插入点算起。重新分页后，图片随参照内容移动，始终归属原题。题图的参照被删除时，图片显示在本题题干末尾。
- `textOffset` 可指定段落内的内容位置，从零算起。文字按 UTF-16 码元计数，行内原子节点算一个位置。换行后跟随该处文字。
- `offsetPt` 从所指文字、内容块或默认起点往下量，单位为磅，负数表示往上。页边的限制只作用于显示。常规参照被隐藏且缺少 `studentAnchor` 时，图片放在所属题目最后可见内容之后。复制题目时，两个位置的 `blockId` 随题内标识一起更新。

未指定上述位置时，图片相对于所在栏和正文中的插入点摆放。`insetPt`、`offsetYPt` 均为非负数，省略时按零处理。栏变窄时限制实际偏移量，保留原值。行内图片和并排图片忽略这两项。

成对显示不会在内容树中添加重复资源、渲染坐标或临时排版节点。图片始终按 ID 引用打包的资源。

## 表格

`table.attrs.widthPt` 是表格的总宽度，以磅为单位，不超过所在栏的可用宽度，省略时占满可用宽度。题干或材料开头的表格给同一行的题号留出位置，后续表格可用整行。编辑器按表格自身的宽度和对齐方式放置表格与拖动控件，文档 CSS 不单独移动或缩放表格。比正文窄的表格按 `table.attrs.align` 摆放：`center` 居中，`right` 靠右，省略时靠左；不认识这一项的版本靠左画。`table.attrs.columnWidthsPt` 为每个逻辑列保存一个正数宽度，合并单元格按它覆盖的列计算；省略时按内容决定列宽。`table.attrs.borderless: true` 隐藏打印、PDF 和 Word 中的单元格边框（编辑时保留浅色虚线引导），用于口算阵列、比较大小或并排看图题等无框排版格。行的 `attrs.heightPt` 是目标最小高度，内容需要更多空间时不会被截掉。

单元格 `tableCell` 的 `content` 中可以直接放 `table`，与段落和其他内容按原顺序排列。内表有自己的行列、合并范围、列宽和边框，宽度以所在单元格的可用宽度为上限。文件含有内表时，清单的 `requires` 包含 `nested-tables`。

开头连续的若干行可以设 `attrs.repeatAsHeader: true`。重复的表头只出现在分页后的显示中，不保存在文档树里。表头的跨行合并必须在这组行之内，编辑行时保持这组行连续。

## 来源记录

### 取自其他文档的题目

从题库、选题篮插入的题目，以及从同一工作区另一份文档复制粘贴来的整道题，都是独立的副本：每个块都获得新 ID，题组内部的 `sourceBlankId` 重新映射，顶层题号改为 `auto`，目标文档中没有的样式引用被去掉，引用的图片复制进目标归档并按 SHA-256 去重。

每份副本都记录来源。`chalklee` 类型的来源标识来源文档，锚点的定位器标识来源题目：

```json
{
  "sources": [{ "id": "source_1", "type": "chalklee", "fileName": "甲卷.chalklee", "relativePath": "初三/甲卷.chalklee" }],
  "anchors": [{ "nodeId": "node_new", "sourceId": "source_1", "locator": { "kind": "chalklee", "nodeId": "question_12" } }]
}
```

`relativePath` 是相对于工作区根目录的路径。来源还可以带 `sha256`、可选的 `label` 和 `coverage: "whole" | "partial"`。

只取题组中的一道小题时，副本是材料加这道小题，定位器的 `nodeId` 是小题的 ID，另用 `groupId` 记原来题组的 ID。

合并、拆分文件得到的文档用同样的写法记录每道题原来在哪里，来源另记 `"combined": true`，表示题目随整份文件而来，不是单独放进来的。没有这一项的旧文档中，锚点的 `nodeId` 与定位器的 `nodeId` 相同时按同样的意思读取：单独放进来的题总有新 ID。

ChalkLee 据此列出一道题用在哪些文档中，不在文件里保存次数。来源文档改名或移动后路径不再对应，按题目 ID 在工作区中找。

### 转换的原稿

PDF、DOC、DOCX 和 EE 原稿的来源类型及定位器类型分别为 `pdf`、`doc`、`docx` 和 `wsd`。Markdown（`.md`、`.markdown`）为 `markdown`，记录按 UTF-8 字节计算的 SHA-256；LaTeX（`.tex`）为 `latex`，SHA-256 只按主文件的字节计算，不含它引用的子文件和图片。这几类来源省略 `coverage` 时视为 `whole`；部分引用和未完成的转换不代表完整转换。`label` 和 `coverage` 需要当前的文档结构版本。

较长的 PDF 可以分批转换到同一份文档。没转完时 `coverage` 为 `partial`，来源另记 `pageCount`（原稿总页数）和 `convertedParts`（每次转换的起止页，从 1 开始，包含首尾两页），例如 `[{ "from": 1, "to": 10 }, { "from": 60, "to": 67 }]`。某一批的页面中已没有锚点（如撤销了这一批）时，这一批视为还没转换；原稿这几页本来就没有内容的记 `"empty": true`，始终视为已转换。全部页面转换完后 `coverage` 改为 `whole`。

PDF 原稿的锚点除页码 `page` 外，还可以带 `box`，表示内容在这一页上的位置：`[左, 上, 宽, 高]`，按页面宽和高的千分之一计（0–1000）。转换时从 OCR 版面、PDF 文字层和题图裁框得到；不知道位置时只记页码。对比原稿时，两边按它互相定位。DOC 和 DOCX 原稿不用锚点记位置，对比原稿时两边按段落的文字互相定位。

试卷和答案分成两个文件、合成一份转换时，`sources` 中先是试卷（`id` 为 `original`），再是答案原稿（`joined_1`）。从答案原稿读出的内容，锚点的 `sourceId` 指向它，页码是它自己的页码。

### 锚点的保留

保存时去掉所属节点已删除或已撤销的锚点，以及不再锚定任何内容的 `chalklee` 来源。转换产生的来源描述整份文档的出处，因此保留。副本不与来源同步，锚点只用于追溯和定位。

## 最小示例

一份带两道题的文档：选择题的题干里有行内公式和一张题图，选项是公式，带答案；填空题用 `blank` 表示填空线。`assets/fig_1.png` 是题图，`manifest.json` 列出它：

```json
{
  "format": "chalklee",
  "formatVersion": "0.1",
  "mediaType": "application/vnd.chalklee+zip",
  "documentPath": "document.json",
  "documentId": "document_example",
  "createdAt": "2026-12-03T00:00:00.000Z",
  "updatedAt": "2026-12-03T00:00:00.000Z",
  "assets": [{ "id": "fig_1", "path": "assets/fig_1.png", "mediaType": "image/png", "byteLength": 11763, "sha256": "图片字节的 SHA-256" }]
}
```

`document.json`：

```json
{
  "schemaVersion": "chalklee/0.3",
  "id": "document_example",
  "metadata": { "title": "期中测试", "createdAt": "2026-12-03T00:00:00.000Z", "updatedAt": "2026-12-03T00:00:00.000Z" },
  "appearance": {},
  "content": { "type": "doc", "content": [
    { "type": "heading", "attrs": { "id": "h1", "level": 2 }, "content": [{ "type": "text", "text": "一、选择题" }] },
    { "type": "question", "attrs": { "id": "q1", "number": { "mode": "fixed", "label": "1" }, "score": 3 }, "content": [
      { "type": "questionStem", "attrs": { "id": "q1_stem" }, "content": [
        { "type": "paragraph", "attrs": { "id": "q1_p" }, "content": [
          { "type": "text", "text": "如图，" }, { "type": "mathInline", "attrs": { "latex": "\\angle 1" } }, { "type": "text", "text": " 等于（　　）." }] },
        { "type": "image", "attrs": { "id": "q1_fig", "assetId": "fig_1", "widthPt": 120, "heightPt": 80, "textAlign": "center" } }] },
      { "type": "optionGroup", "attrs": { "id": "q1_options" }, "content": [
        { "type": "option", "attrs": { "id": "q1_a", "label": "A" }, "content": [
          { "type": "paragraph", "attrs": { "id": "q1_a_p" }, "content": [{ "type": "mathInline", "attrs": { "latex": "100^\\circ" } }] }] },
        { "type": "option", "attrs": { "id": "q1_b", "label": "B" }, "content": [
          { "type": "paragraph", "attrs": { "id": "q1_b_p" }, "content": [{ "type": "mathInline", "attrs": { "latex": "105^\\circ" } }] }] }] },
      { "type": "questionAnswer", "attrs": { "id": "q1_answer" }, "content": [
        { "type": "paragraph", "attrs": { "id": "q1_answer_p" }, "content": [{ "type": "text", "text": "B" }] }] }] },
    { "type": "question", "attrs": { "id": "q2", "number": { "mode": "fixed", "label": "2" } }, "content": [
      { "type": "questionStem", "attrs": { "id": "q2_stem" }, "content": [
        { "type": "paragraph", "attrs": { "id": "q2_p" }, "content": [
          { "type": "text", "text": "点 P 到 " }, { "type": "mathInline", "attrs": { "latex": "y" } }, { "type": "text", "text": " 轴的距离是" },
          { "type": "blank", "attrs": { "id": "q2_blank", "widthPt": 60 } }, { "type": "text", "text": "." }] }] }] }] },
  "provenance": { "method": "import", "sources": [{ "id": "original", "type": "pdf", "fileName": "期中测试.pdf" }],
    "anchors": [{ "nodeId": "q1", "sourceId": "original", "locator": { "kind": "pdf", "page": 1, "box": [80, 270, 840, 120] } }] }
}
```

`appearance` 为空时使用标准样式。题号写成 `fixed` 时按原稿印的号；从 1 起连续的固定题号在编辑后存为 `auto`。

`metadata` 中的 `year`、`grade`、`subject` 分别保存年份（1990–2100）、年级（1–12）和学科。省略字段时自动识别，空字符串表示老师选择了“未设置”，改名或重开后仍留空。`note` 是老师写的备注（最多 2000 个字符），例如哪所学校、什么时候考的、考得怎样，可以按它搜到这份文档。`citation` 是这份文档的题目出处（最多 40 个字符），如“2018 蛟川二模”。文档出处不印在原卷上，经题库或合并复制到别的文档时，仍在继承的题会带上它作为出处。省略 `metadata.citation` 时从文件名和标题自动识别。空字符串表示老师已清空文档出处，改名或重开后仍留空。这些字段都可选。

## 标准样式

`appearance` 只保存文档改过的部分。`appearance.page`、`appearance.body`、`appearance.defaults` 中的每一项，以及 `questionStyles`、`optionStyles`、`answerStyles`、`analysisStyles` 中的每个命名样式，要么省略，要么整项属于文档自己：页边距、字体列表和一个命名样式各算一项。标准选项样式包含 `option.exam`（字母标号）、`option.checkbox`（选项后方框 `marker: "square-after"`，用于小学画“√”选择题）与 `option.plain`（无标号 `marker: "none"`）。

省略的项取应用的标准样式，即 [appearance.ts](../packages/format/src/appearance.ts) 中的 `CHALKLEE_STANDARD_APPEARANCE`。因此标准样式改变时，从未改过这些项的文档随之变化；完全使用标准样式的文档保存为 `"appearance": {}`。读取时用 `chalkLeeResolvedAppearance` 得到完整样式，写入时用 `chalkLeeAppearanceChanges` 只保留差异。

## 课件

`appearance.page.size` 可以为 `slide`，即用于投屏教学的 16:9 纸张：竖向为 540 × 960 pt，按幻灯片的用法设 `orientation: "landscape"` 时为 960 × 540 pt。

题目样式设 `breakBefore: "page"` 时，使用该样式的每道题在屏幕、打印、PDF 和 Word 中都另起一页；超过一页的题接到下一页，小题与所在题组保持在一起。给默认题目样式设 `breakBefore: "page"`，每页放一道题，增删题目或调整顺序后依然如此。

## 奇偶页不同

`appearance.page.differentOddEven` 可选，为 `true` 时文档按双面印刷、装订成书排版，双数页（书的左手页）是单数页（右手页）左右对调后的样子：

- 页边距：`marginsPt.left` 是装订一侧（内侧）的页边距，`marginsPt.right` 是外侧的，双数页两边对调。正文宽度不变，所以换行和分页与不对调时相同。左右页边的页面装饰在双数页按对调后的宽度画。
- 页眉页脚：双数页显示单数页左右对调后的文字，页码始终在外侧；`headerFooter.evenHeader`、`evenFooter` 可以给双数页另写文字（见“页眉页脚”）。

页码从正文第一页算起，封面和目录不算。导出 Word 时写成 Word 的“奇偶页不同”页眉页脚，左右页边距不同时还写成对称页边距。

## 分栏

`appearance.page.columnCount` 可选，为 1–12 的整数，默认 1；`appearance.page.columnGapPt` 可选，为非负磅值，默认 24 pt。没有这两个字段的文件保持单栏。

分栏作用于整份文档：内容自上而下填满一栏，再从左到右换栏，然后进入下一张纸；最后一张纸不做平衡。手动插入的 `pageBreak` 从下一张纸的第一栏开始。

`pageBreak` 的 `attrs.column` 可选，为 2–12 的整数，表示后面的内容从本张纸的第几栏开始（两栏时 `2` 即右栏），不换到下一张纸；前面增减内容时位置不变。前面的内容已经排到这一栏或更后的栏时，后面的内容接着排；写的栏数多于文档的栏数时按最后一栏算；单栏时不起作用，后面是横跨各栏的大标题时也不起作用。它只写在文档顶层，不在纸面上显示。用到它的文档在清单中写 `"requires": ["column-start"]`。

长段落、题目和表格可以跨栏。栏间距和分页占位只是显示效果，不插入内容，也不改变保存的题目样式。

`appearance.page.columnRule` 可选，是栏与栏之间的分隔线：`style` 为 `solid`、`dashed` 或 `dotted`，`widthPt` 默认 0.5 pt（大于 0，至多 6），`color` 省略时同文字颜色。单栏时不画。

`appearance.page.titleAcrossColumns` 可选，为 `true` 时大标题横跨各栏，下面的内容再分栏；省略或为 `false` 时大标题排在所在的栏里。作用于文档中每个不在框里的一级标题。紧接在大标题下面的副标题、作者与日期、居中的短行，以及姓名班级、考试时间和满分这样的行随大标题一起横跨，最多四行。单栏时不起作用。大标题不在页首时，它上面的内容左右两栏齐平。

### 局部分栏

单栏的文档中，一个框可以带 `attrs.columns`，只让这个框里的内容分栏：

```json
{ "type": "box", "attrs": { "id": "box_7", "kind": "分栏", "label": "", "styleRef": "box.mine-columns", "columns": { "count": 2, "rule": { "style": "dashed" } } }, "content": [ ... ] }
```

`count` 为 2–4 的整数；`gapPt` 为 0–144 的磅值，默认 18 pt；`rule` 的写法同 `columnRule`。框里的内容先填满左栏再换到右栏，一张纸放不下时接到下一张纸，在每张纸上同样先左后右；最后一部分左右两栏齐平，框后的内容回到整页宽。不能拆开的题目和图片整个留在一栏里。整份文档已经分栏时 `columns` 不起作用。

单栏讲解后接双栏练习这类局部分栏，用种类为“分栏”（属于正文，不进题库）、不印标题的框把这段内容装起来，它的样式通常不画边框和底色。去掉这样的框的分栏时，内容回到正文；有边框的框（如一块分两栏排的知识要点）去掉分栏后框还在。

### 文字绕排的框

顶层的框可以带 `attrs.layout`，放在它后面文字的左边（`"wrap-left"`）或右边（`"wrap-right"`），如列表旁的一张提示卡：

```json
{ "type": "box", "attrs": { "id": "box_9", "kind": "注意", "label": "", "layout": "wrap-right", "widthPt": 150 }, "content": [ ... ] }
```

后面的段落绕着它排，排过它之后回到整行宽；不画线的表格（`borderless`）也排在它旁边，用来把几项对齐排成几列；标题、题目、画线的表格和别的框从它下面开始；只有紧跟在 `"wrap-left"` 框后面的 `"wrap-right"` 框与它并排，两个框各占半栏（写了 `widthPt` 的按宽度），后面的内容从两个框下面开始。`widthPt` 为 36–2000 的磅值，不写时按内容定宽，最宽半栏。这样的框不在中间分页：一页放不下时，它和旁边的几行文字一起换到下一页。没有 `layout` 的框独占一行；带 `columns` 的框不绕排。导出 Word 时仍独占一行。

顶层的图形（`graphic`）和不分栏的框里直接放的图形同样可以带 `attrs.layout`，如讲解旁或方法框里步骤旁的函数图象，宽度仍是 `widthPercent`，换页规则与框相同；导出 Word 时浮在后面一段的旁边，文字四周环绕。

## 文档 CSS

文档可以带可选的 `appearance.design: { name?: string, css: string }`。CSS 保存在归档的 `document.json` 中，只有这一份，最多 100,000 个字符。没有这个字段的文档保持原来的样子。可编辑的内容仍是文档树和资源，HTML 由编辑器生成，不作为替代的内容树保存。

渲染时解析 CSS，并把选择器的作用范围限制在本编辑器的内容之内。`:root` 指这份文档的纸张，可以设置字体排印和 `--design-*` 变量；纸张的正文字体、字号和行距由 `appearance.body` 写在纸张元素上，`:root` 要覆盖它们须加 `!important`。应用界面、其他文档、编辑控件、已填充的框标题和分页占位都不受影响。打印副本保留同一份限定范围的样式，并优先于打印的默认样式。纸张尺寸通过 `appearance.page` 设置，不通过 CSS。

装饰可以使用：`::before`、`::after` 和 `::marker` 上的生成文字与浮动，`position: relative | absolute`，-5 到 3 的 `z-index`，变换，`overflow: hidden | clip`，以及以 `data:image/…` URL 写进 CSS 的图片（SVG、PNG、JPEG、GIF 或 WebP）。网络和文件引用、字体下载、fixed 或 sticky 定位、动画、过渡、转义和嵌套都会被拒绝。

标题开头的号在纸上单独成一部分，标题样式可以把它和后面的文字分开画，如“第1讲”放在深色块里、“平面向量”放在浅色底上。省略 `attrs.numberLength` 时，应用自动认出开头的号：第1讲、第三章、专题二、题型一：、一、、（一）、1.、1.2；“2024年”“1.5倍”这样的开头和只有一个号的标题不算。`numberLength` 是老师指定的分法，即开头单独成一部分的字数（前后的空格不算进这一部分），`0` 表示不分。

段落和标题可以带 `attrs.role`，用一个简短的小写名称说明用途，如 `subtitle`、`byline`、`lead` 或 `key`。它显示为 `data-role`，文档 CSS 可以据此按用途设计样式，同一段 CSS 套用到其他文档时依然有效。应用认识的用途有：`subtitle` 副标题、`byline` 作者与日期、`lead` 导语、`key` 重点句、`note` 说明、`quote` 引文，没有模板或样式表给它们样子时，应用也会画出各自的默认样子（如副标题居中、说明小一号灰字、引文用楷体并左右缩进）。样式表中 `role.<用途>` 的 `name` 是老师给这种段落起的名字（如把说明叫作“提示”），只改名时 `look` 可以为空。

### 稳定标记

文档 CSS 只应通过以下标记选择内容。它们在编辑器的纸张和打印副本上都存在，以后的版本只增不减；以 `.chalklee-` 开头的类名属于内部实现，可能随时变化。

| 标记 | 元素 |
| --- | --- |
| `h1`–`h6`、`p` | 标题和段落 |
| `[data-node-id="…"]` | 按稳定 ID 选择任意块或区域 |
| `[data-role="…"]` | 按用途选择段落和标题 |
| `[data-chalklee-heading-number]` | 标题开头单独成一部分的号，如“第1讲”“一、” |
| `[data-chalklee-question]`、`[data-chalklee-question-group]` | 题目（包括小题）和题组 |
| `[data-question-style="…"]`、`[data-question-type="…"]` | 按样式名和题型选择题目，题型用老师看到的名称，如 `[data-question-type="实验探究题"]` |
| `[data-chalklee-region="stem" \| "material" \| "answer" \| "analysis"]` | 题目的各个区域 |
| `[data-chalklee-subquestions]`、`[data-chalklee-solution]` | 题组的小题列表；汇总在文末的答案和解析 |
| `[data-chalklee-options]`、`[data-chalklee-option]`、`[data-chalklee-option-label]` | 选项组、单个选项、选项标号 |
| `[data-chalklee-box]`、`[data-box-style="…"]` | 框，以及按样式名选择框 |
| `[data-chalklee-frame-label]` | 框的标题 |
| `[data-chalklee-frame-number]` | 框单独编号时标题后的序号，如“例1”的“1” |
| `[data-chalklee-frame-decoration]` | 框的装饰层，覆盖整个框 |
| `[data-chalklee-table]`、`[data-chalklee-image]`、`[data-chalklee-image-caption]` | 表格、图片和图注 |
| `[data-chalklee-inline-math]`、`[data-chalklee-block-math]` | 行内公式和独立公式 |
| `[data-chalklee-answer-lines]`、`[data-chalklee-answer-line]` | 供学生书写的行和其中的一行；不画线的带 `[data-style="blank"]` |

[外部 AI 应用连接](external-agent-mcp.md)提供读取、修改和预览这些样式数据的工具。

## 题目样式

`appearance.questionStyles` 调整题目的间距和分页。`question` 和 `questionGroup` 通过 `attrs.styleRef` 选择样式，没有时用 `appearance.defaults.questionStyleRef`。

```json
{ "spaceBeforePt": 15, "spaceAfterPt": 22, "gapPt": 9, "breakInside": "avoid", "breakBefore": "page" }
```

`spaceBeforePt` 和 `spaceAfterPt` 是题目外的间距，`gapPt` 是题目内部各区域之间的间距，单位都是磅。`breakInside: "avoid"` 尽量不让题目跨页，`breakBefore: "page"` 让题目另起一页。题目的外框和“例1”这样的题号由它的种类定，见[段落样式与题目种类](#段落样式与题目种类)。

ChalkLee 0.4 之前，题目样式还可以带边框、背景、圆角、内边距和 `frame`，题目和题组可以用 `attrs.frameLabel` 改写自己的标题。应用读入这样的文档时，把正文中每道带边框的题放进一个只装这道题的框：样式复制到 `boxStyles`（`question.example` 成为 `box.example`），`frameLabel` 成为框的 `label`，样子、标题和编号都与原来相同；框里的题去掉自己的边框。下次保存时按新的写法保存。

`runtimeFrame`、`runtimeStyle` 等运行时的显示属性不保存在文档中。一个样式被多个节点共用时，若只想改其中一个，应另建一个样式定义，并更新该节点的 `styleRef`。

## 框

`box` 是顶层块，在印出的标题下框住一段内容，如讲义中的“学习目标”“定义”“注意”“例题”。它可以包含段落、独立公式、表格、图片、图形、答题线、题目和题组；标题和其他框放在框外面。框不是题目，框里的题目照常编号、进入题库和导出；只装一道题的框可以按标题单独编号，见下文的 `frame.numbered`。

```json
{ "type": "box", "attrs": { "id": "box_1", "styleRef": "box.note", "label": "注意" }, "content": [ { "type": "paragraph", "attrs": { "id": "p_1" } } ] }
```

`attrs.kind` 是这个框的种类（1 至 20 个字），如“知识要点”“方法”“学习目标”，与印出的 `label` 分开：标题清空或改成别的字，它仍是原来的种类。省略时由标题判断，标题后的编号和外面的【】不算，“方法2”是“方法”。`attrs.ownStyle: true` 表示 `styleRef` 指的样式只给这一个框用：同种类的其他框换了样子，它保持自己的。种类属于知识还是正文见[知识](#知识)。知识的框要看得出来，所以没有边框、底色和装饰的框不清空标题。

`appearance.boxStyles` 把样式名映射到框的样子：

```json
{
  "backgroundColor": "#f0f8f5",
  "border": { "style": "solid", "widthPt": 0.8, "color": "#66a99a" },
  "borderRadiusPt": 3,
  "paddingPt": { "top": 12, "right": 16, "bottom": 14, "left": 16 },
  "spaceBeforePt": 15,
  "spaceAfterPt": 22,
  "breakInside": "avoid",
  "frame": {
    "label": "随堂练习",
    "labelPosition": "top-left",
    "labelStyle": "filled",
    "accentColor": "#2d7b6b"
  }
}
```

`spaceBeforePt` 和 `spaceAfterPt` 是框外的间距，单位是磅；`breakInside: "avoid"` 尽量不让框跨页。另有几个可选字段：

- `textFlush`：为 `true` 时框里的文字与正文左右对齐，边线和底色按内边距伸到正文外面；绕排的框不受影响。
- `name`：老师看到的样式名称，如“方格纸”，最多 40 个字符。
- `css`：该样式框的装饰，最多 20,000 个字符。
- `text`：框里文字的写法，没写的项跟着正文：`fontFamilies`、`fontSizePt`、`fontWeight`（`normal` 或 `bold`）、`italic`、`underline`、`color`、`lineHeight`；以及框里正文段落的 `textAlign`、`spaceBeforePt`、`spaceAfterPt` 和缩进（写法与[样式表](#段落样式与题目种类)的 `look` 相同）。第一段的段前和最后一段的段后不画，框自己留边。框里的题目不受影响。
- `appliesTo`：这个样式给哪些种类用，是一组词，最多 40 个，每个最多 20 个字，见下文“种类与样式”。
- `basedOn`：老师在文档里单独改过某一种框的样子时，写原来的样式名。这样的样式只属于那一种，不参与按名称选样式。

`frame` 可选。`labelPosition` 默认为 `top-left`，也支持 `top-center` 和 `left`；`labelStyle` 默认为 `plain`，也可以用 `filled`。`accentColor` 缺省时取边框颜色。标题为空时隐藏标题但不去掉边框，标题最多 120 个字符。

可选的 `frame.design` 选择 `line`、`ribbon`、`fold`、`dashed`、`rail`、`double` 或 `band` 装饰，省略时为普通边框。装饰与颜色、边框样式和宽度、圆角及标题位置相互独立，由样式数据生成，不添加到可编辑内容中。

`frame.numbered` 为 `true` 时，这种样式的框按标题单独编号：标题后接这个框在同一标题的框中的序号，如“例1”“例2”“变式1”，标题以拉丁字母结尾时中间加一个空格（“Example 1”）。同一标题按框自己的 `label` 计数，没有时按样式的标题；框自己的标题已以数字结尾时照原样显示，仍占一个序号；空标题隐藏标题，也占一个序号。框里装着题目时，题目照常编号，框的序号只是它自己的标题。题目的外框由它的种类定（见[段落样式与题目种类](#段落样式与题目种类)），不靠框：旧版本把一道题单独装进按标题编号的框来印“例1”，应用打开这样的文档时把框拆掉，这道题设成标题对应的种类（标题与某一种的前缀相同的归那一种，如“例”归例题；没有的新开一种，以这个标题为名称和前缀，编号写法和【】按框原来的显示），框的样式成为这一种题的外框，纸面不变。`false` 表示老师关掉了单独编号，与省略时显示相同，但应用打开文档时不再把“例1”“例2”这样的标题改成单独编号。

可选的 `frame.numberStyle` 决定单独编号的写法：省略或 `arabic` 写成“例1”；`chinese` 用汉字计数，写成“题型一”，标题已以汉字数字结尾时照原样显示；`sub` 接着前一个单独编号的框编，写成“变式1-1”“变式1-2”，前一个框指它之前最近的、编号方式不是 `sub` 的单独编号框，它的序号换了，`sub` 框就从 1 重新数，前面没有这样的框时写成“变式1”。`frame.numberBrackets` 为 `true` 时标题和编号印在【】里，如“【例1】”；答案附录和 ChalkLee AI 仍用不带括号的名称。不认识这两个字段的旧版本按“例1”显示。

框使用自己的 `styleRef`，没有时用 `appearance.defaults.boxStyleRef`，再没有时用应用的普通边框。尚未定义的 `styleRef` 会保留，在加入同名样式（例如套用模板）之前按默认样式显示。`attrs.label` 是框自己的标题，省略时显示样式的 `frame.label`，`""` 隐藏标题。修改框的标题不会改动它的样式。框自己的标题可含[行内公式](#标题中的公式)，纯文字最多 120 个字符。

**种类与样式**：种类的名称属于文档，样子属于模板。文档套用模板时，或者文档里新加一种框时，按名称选一次样式，把样式名写进 `styleRef`，此后不再自动改变。选的次序是：标题与种类同名的样式；`appliesTo` 里写有这个名称的样式；名称中含有 `appliesTo` 或样式标题中某个词的样式，几个都含有时取词最长的。都没有时用默认样式。`appliesTo` 省略时，标题属于要点、方法、注意等常见用途的样式各有一组常用的词，如“方法”含技巧、规律、步骤、总结、归纳；写成空数组时只给同名的种类用。知识和正文各在自己的样式里选。

框样式的 `css` 只作用于使用该样式的框，在纸张和打印副本上都生效。每个选择器都以框本身 `[data-chalklee-box]` 开头，之后可以接 `> [data-chalklee-frame-label]`（标题）、`> [data-chalklee-frame-decoration]`（覆盖整个框的装饰层，用于绘制装饰及其 `::before`、`::after`）或框里的内容。规则与[文档 CSS](#文档-css) 相同：图片只能用 `data:image/…` URL，不允许网络或文件引用、动画、转义、嵌套和 `:root`，生成文字只能用在 `::before`、`::after` 和 `::marker` 上。`border`、`padding` 等字段直接写在框元素上，CSS 要替换它们需要加 `!important`。框里题目的答案和解析要与全文不同时，在 `[data-chalklee-box]` 上设置与文档 CSS 相同的 `--design-solution-*` 变量；应用选用的样子写在 `/* chalklee-solutions: <id> */` 与 `/* end chalklee-solutions */` 之间，并把没有用到的变量设为 `initial`，免得透出全文的样子。框样式的 CSS 违反这些规则时文档不会被保存；导出 Word 时保留边框、背景和框里文字的写法，没有 `border` 的样式保留 CSS 画在框本身上的四边线条，其余 CSS 不带。

```json
"box.grid": { "name": "方格纸", "border": { "style": "solid", "widthPt": 0.75, "color": "#7aa7c7" },
  "css": "[data-chalklee-box] { background-image: linear-gradient(#dbe9f4 .5pt, transparent .5pt), linear-gradient(90deg, #dbe9f4 .5pt, transparent .5pt); background-size: 9pt 9pt; }" }
```

## 页眉页脚

`appearance.headerFooter` 保存每页重复的页眉和页脚：

```json
{
  "header": { "left": "{title}", "right": "第 {page} 页／共 {pages} 页", "rule": true },
  "footer": { "center": "© 数学教研组" },
  "differentFirstPage": true,
  "fontSizePt": 9,
  "color": "#374151"
}
```

每一行可以有 `left`、`center`、`right` 三段文字，以及与正文之间的可选分隔线 `rule`。`outer` 是写在外侧页边里的文字，居中于页边、离纸边至少 10 毫米：单数页在右，纸张设为奇偶页不同时双数页在左，常用来把页码放在笔记栏下。`{page}`、`{pages}` 和 `{title}` 分别替换为页码、总页数和文档标题；`{chapter}` 和 `{section}` 替换为这一页所在的大标题（h1）和标题 1（h2）：取在这一页开始的第一个，没有就取之前最后一个，新的大标题开始后，之前的标题 1 不再沿用。一行的 `style.pageNumber` 把 `{page}` 印成页码章，`look` 为 `circle`（实心圆）、`ring`（圆圈）、`square`（实心方块）、`pill`（实心胶囊）、`halo`（实心圆外隔一圈白、再套一圈两侧断开的细环）或 `oval`（实心椭圆），`color` 默认用这一行的颜色；`textColor` 是数字的颜色，实心的默认白色；`textWeight` 为 `normal` 或 `bold`（默认）。`differentFirstPage` 让第一页（例如封面）不显示页眉和页脚。纸张设为奇偶页不同（`appearance.page.differentOddEven`）时，双数页（书的左手页）使用 `evenHeader`、`evenFooter` 中的文字，外观沿用单数页；没有这两项时，双数页显示单数页左右对调后的文字，页码始终在外侧。`fontFamilies`、`fontSizePt`、`color` 和 `ruleColor` 可选。

没有 `headerFooter` 的文档在页脚居中显示 `第 {page} 页／共 {pages} 页`，`{}` 表示页眉页脚都不显示。编辑器、打印、PDF 和 Word 使用同一设置，打印时的页眉页脚由页边距区域生成。

每一行可以带自己的 `style`，没写的部分取上面的共用设置：

```json
"header": { "left": "{title}", "style": { "fontSizePt": 9, "color": "#111111", "fontWeight": "bold",
  "rule": { "style": "double", "widthPt": 0.5, "color": "#111111" } } }
```

`fontWeight` 为 `normal` 或 `bold`，`letterSpacingEm`（0–1）设置字间距，`fontFamilies` 是这一行自己的字体。`gapPt`（0–60）是这一行与正文的距离，省略时随页边距取 4–12。`rule` 替代这一行的 `rule` 开关：`style` 为 `solid`（默认）、`dashed`、`dotted` 或 `double`；`widthPt` 是每条线的宽度，默认 0.5；`color` 默认取 `ruleColor`；`bothSides: true` 在文字另一侧再加一条线，让文字夹在两条线之间。页眉页脚只包含文字和线条，因此无论是否打印背景都会显示。

## 标题中的公式

封面的标题和副标题、目录页标题、框自己的标题和题目小标题都用字符串保存。用 `$…$`、`$$…$$`、`\(…\)` 或 `\[…\]` 标出的公式按行内公式排版。金额、未写完和无法识别的公式保留原文。

这些字段含有公式起始符时保留整行源码，包括编辑中的草稿。只有字段长度超过对应的纯文字上限时，清单的 `requires` 才加入 `long-titles`，防止旧版截断原文。

## 封面

`appearance.cover` 为文档添加封面，省略时没有封面。封面单独占一页，排在正文之前：应用把它画满第一张纸（包括页边距），不显示页眉、页脚和页面装饰。页码从正文第一页开始计算，`{pages}` 只计正文的页数。

```json
{ "title": "高一数学讲义", "subtitle": "第一章 函数", "subject": "高一数学", "author": "实验中学", "date": "2026 年 11 月" }
```

所有字段都可选，省略时不显示，只有 `title` 例外：未给出时显示文档标题，`""` 不显示。`title` 和 `subtitle` 可含[行内公式](#标题中的公式)，纯文字各限 60 个字符。其余字段最多 40 个字符。`{}` 是只有文档标题的封面。可选的 `style` 改变封面的样子：

```json
{ "align": "center", "titleTop": 0.34, "titleSizePt": 30, "titleWeight": "bold", "titleColor": "#1c2024", "color": "#60646c", "fontFamilies": ["Songti SC"], "svg": "<svg>…</svg>" }
```

`align` 为 `center` 或 `left`。`titleTop`（0.08–0.8）以页面高度的比例确定标题和副标题距顶部的位置，其余字段排在下边距之上。`svg` 画满整张纸、位于文字之下，规则与[页面装饰](#页面装饰)相同；用百分比布局，以适应各种纸张。打印时封面是一张没有页边距的纸；在 Word 中封面是单独的一节，图形衬在文字下方，正文所在的节从 1 开始编页码。

## 目录

`appearance.tableOfContents` 添加目录，省略时没有目录。目录与封面一样单独占页，排在封面之后、正文之前，不显示页眉、页脚和页面装饰。应用列出正文中的顶层标题及其所在页码，并自动保持更新，所以文档只保存目录的样子：

```json
{ "levels": 2, "title": "目录", "style": { "leader": "dots", "titleAlign": "center", "firstLevelBold": true, "color": "#1c2024", "accentColor": "#1c2024", "fontFamilies": ["Songti SC"] } }
```

所有属性都可选。正文以一级标题开头、且全文只有这一个一级标题时，它是文档标题，不列入目录。`levels`（1–3，默认 2）从列出的最高一级标题往下数；开启 `headingNumbering` 时条目带自动编号。`title` 可含[行内公式](#标题中的公式)，纯文字最多 20 个字符，`""` 不显示标题。含公式的标题整行排版，不逐字装饰。`leader` 是条目通向页码的引导线：`dots`、`line` 或 `none`。`accentColor` 是目录标题和顶层条目的颜色。`titleLook` 为 `blocks` 时目录标题的每个字写在一块主色方块上（大小相间），后面跟英文 CONTENTS；`stack` 是同样的方块放大近一倍，第二块叠在第一块的右下角；默认 `plain`。`titleOnEveryPage` 为 `true` 时目录有几页就在每页都印标题。`firstLevelLook` 为 `box` 时每个顶层条目套一个浅色虚线圆角框；默认 `plain`。目录标题画成方块或条目套框时，`accentColor` 默认用模板的主色。`firstLevelColor` 和 `firstLevelFontFamilies` 是顶层条目自己的颜色和字体，默认分别同 `accentColor` 和 `fontFamilies`。

条目的疏密用这几项设置：`fontSizePt`（8–18）是各级统一的字号，默认逐级为 12、11、10.5；`rowHeightPt`（13–40）是一行条目的高度，默认 24；`groupSpacePt`（0–40）是每个顶层条目上方多留的空，一页的第一条不留；`indent` 为 `false` 时下级条目不缩进；`sideMarginPt`（20–160）是目录页左右的页边距，默认与正文相同。`svg` 画满整张目录页、位于文字之下，规则与[页面装饰](#页面装饰)相同；在 Word 中它放在目录这一节的页眉里。

标题的 `attrs.omitFromContents` 为 `true` 时，这个标题和它下面的各级标题都不列入目录，正文和自动编号不变；省略时照常列入。

条目照标题写出文字、上下标和公式，标题里的换行写成空格，图片不列。一行放不下时接着写下一行，页码跟在最后一行；条目多时接到下一页，页码从正文第一页开始计算。答案与解析汇总在文档末尾时，“参考答案与解析”自动列在最后。PDF 中点条目跳到对应的标题。在 Word 中目录是单独的一节，包含一个目录域，先写好屏幕分页的页码，Word 打开文档时按自己的分页更新。

## 页面装饰

`appearance.hidePageDecorations` 为 `true` 时，保留 `pageDecorations` 里的图形和原有顺序，屏幕、打印和 PDF 只显示其中独立控制的密封线与水印。重新显示装饰时省略该字段。隐藏装饰的文件在清单中声明 `hidden-page-decorations`，避免旧版误印。

`appearance.pageDecorations` 最多保存十二个画在页面上的图形，如左页边的卷头或正文下方的水印：

```json
{ "place": "left", "pages": "first", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\">…</svg>" }
```

`place` 为 `left` 或 `right`（两侧页边距），`content`（正文区域，画在文字之下），或 `page`（整张纸，画在正文、页眉和页脚之下）。`pages` 为 `all`（默认）、`first`、`rest`（除第一页外的每一页）、`odd` 或 `even`，页数从正文第一页算起。图形中的 `{title}`、`{page}`、`{pages}`、`{chapter}` 和 `{section}` 在每一页替换，含义与页眉页脚相同，可以画页码章或写着章名的页眉色带。早于这些写法的版本中，`content` 和 `page` 图形只用于所有页面或第一页，页码和章名留空。早于 `page` 的版本不显示整页图形，保存时原样保留。

SVG 填满所在区域，区域的磅值尺寸由纸张和页边距决定：把根元素的 viewBox 设为这个尺寸，或用百分比布局。图形只作为图片显示：脚本、事件属性、嵌入页面以及对图形之外任何内容的引用（`data:image/…` 图片除外）都会被拒绝。两侧的图形印在所选页面的页边距中，正文区域和整页的图形画在所选的每一页上。导出 Word 时不包含页面装饰。

## 标题编号

`appearance.headingNumbering: { style: "decimal" | "chinese", fromLevel?: 1 | 2 | 3 }` 从 `fromLevel`（默认 2）开始，为至多三级标题编号。`decimal` 生成 1、1.1、1.1.1，`chinese` 生成 一、（一）、1.。编号只在显示和输出时生成，不属于标题文字。文档 CSS 可以通过标题的 `::before` 设计编号样式。标题的文字包在 `<span class="chalklee-heading-text">` 里，文档 CSS 可以只给文字加底色、边框，做成标签，标题本身仍占满一行，可以画通栏的线。

## 题号

`appearance.questionNumbering` 设置全文题号的写法和样子：

```json
{ "style": "dot", "subStyle": "paren", "fontWeight": "bold", "color": "#0D74CE", "frame": false }
```

所有字段都可选：

- `style` 是题号的写法：`dot`（1.）、`comma`（1、）、`paren`（(1)）、`circle`（① 到 ㊿，之后为 51.）或 `plain`（只有数字，通常与 `frame` 一起用）。
- `subStyle` 是题组中小题的写法，可选 `paren`、`dot` 或 `circle`。
- `subLook` 只设置小题号的外观。`text` 按 `subStyle` 显示文字，`disc`（圆形）、`rounded`（圆角方框）、`outline`（描边）用数字绘制，保留 `subStyle` 供切回文字时使用。省略时沿用文档的设计。接着全卷编号的小题沿用大题号。
- `subFrame` 指定各小题的外观。`none` 去掉小题外框和底色，`line` 画细线框，`tint` 铺浅底。线框和底色采用调浅的小题号颜色。
- `subGapPt` 是相邻两行小题之间的距离，单位为磅，取值 0 到 72。并排的小题保持原有水平间距。省略 `subFrame` 或 `subGapPt` 时相应外观沿用文档的设计。接着全卷编号、共用选项和关联填空的题组不使用这两项。
- `fontWeight` 为 `normal` 或 `bold`，`color` 为十六进制颜色，`frame: true` 给题号加细框。
- `slotPt` 是题号一共占的宽度，也就是题干文字的起点，12 至 90 磅，画成一块的题号占满它；省略时按题号的写法取。`subIndent: true` 时小题从大题题干的起点开始排，省略时从题号的位置开始。`subFontWeight` 是小题号的粗细，`normal` 或 `bold`，`subColor` 是小题号的颜色。省略时沿用小题号设计或所在大题的题号设置。接着全卷编号的小题不受这两项影响。

没有这项设置的文档使用 `dot`、`paren`、加粗、深蓝 `#113264`，不加框。

题号只在显示和输出时生成，不属于题目文字。固定题号（`number: { mode: "fixed", label }`）只含数字时，无论写成 `3`、`3.`、`3、`、`(3)`、`（3）` 还是 `③`，都按样式显示；带字母或文字的标号（如 `例1`）按原样印出。

文档 CSS 可以用以下变量重新设计题号，设在 `:root`、`[data-question-style]` 或 `[data-chalklee-subquestions]` 上：`--design-number-color`、`--design-number-weight`、`--design-number-background`、`--design-number-border`、`--design-number-radius`、`--design-number-box`（题号框的宽度）和 `--design-number-align`。`--design-number-slot` 只在 `:root` 上设置，用 pt 写出题号一共占的宽度，也就是题干文字的起点。

小题号的自定义设计把变量写在 `[data-chalklee-subquestions]` 上。切换样式时，`appearance.designedLooks` 中 `for` 为 `"subNumbers"` 的条目保存这部分 CSS 和当时的 `subStyle`、`subFontWeight`、`subColor`。恢复时保留大题号、小题外框、对齐位置和间距。

导出 Word 时题号保留为可编辑文字。圆形小题号使用带圈数字，圆角方框使用字符底纹，描边使用字符边框。复杂图形以卷面和 PDF 为准。

文档 CSS 可以在 `:root` 上用以下变量重新设计答案和解析，题后的答案、解析和题组汇总的答案一起变：`--design-solution-color`（答案标签）、`--design-solution-analysis-color`（解析标签，默认同答案）、`--design-solution-text`（答案和解析的文字，默认同正文或区域样式的颜色）、`--design-solution-label-background`、`--design-solution-label-text`、`--design-solution-label-radius`、`--design-solution-label-padding`（填色标签）、`--design-solution-divider`（标签右侧的竖线）、`--design-solution-background` 和 `--design-solution-border`（答案块的底色和边线）。应用自带的答案解析样式写在 `/* chalklee-solutions: 名称 */` 与 `/* end chalklee-solutions */` 之间，换一种时整段替换。

## 段落样式与题目种类

`appearance.styles` 是文档的段落样式表，省略时全用模板和应用的样式：

```json
{
  "version": 1,
  "paragraphs": {
    "h2": { "id": "h2", "name": "标题 1", "look": { "fontSizePt": 14, "color": "#0D74CE" } },
    "q.2": { "id": "q.2", "name": "例题", "look": { "fontWeight": "bold" } }
  },
  "categories": { "2": { "boxStyleRef": "box.example" }, "4": { "kind": "变式", "label": "变式", "numberStyle": "sub" } }
}
```

`paragraphs` 按所管的段落记，键与 `id` 相同：`h1` 至 `h6`、`body`、`role.<用途>`（如说明 `role.note`、引文 `role.quote`）、全部题目的 `q.stem`、`q.option`、`q.answer`、`q.analysis`，以及某一种题的 `q.<第几类>`（整道题，如 `q.2`）和 `q.<第几类>.stem` 等。`look` 只写改过的项，包括字体、字号、粗细、斜体、下划线、颜色、对齐、行距、段前段后、缩进、底色、边框和分页；标题的 `number` 是编号那几个字（“第一讲”“一、”，手写的和自动的都算）自己的字体、字号、粗细、斜体和颜色，省略时与标题相同；缩进以字符计的写 `firstLineIndentChars`、`indentLeftChars`、`indentRightChars`（首行缩进 2 字符写 `2`，随字号变），同时写上相应的磅值 `firstLineIndentPt`、`indentLeftPt`、`indentRightPt`，供不认识字符写法的应用使用，两者都有时按字符画。单独一段的首行缩进同样写在这一段或标题的 `attrs` 上，`firstLineIndentChars` 优先于 `firstLineIndentPt`，两者都有时优先于样式。正文的缩进、底色和边框不用在表格里，首行缩进也不用在列表、居中和右对齐的段落上；`border` 默认画在四边，`borderSides` 写出只画哪几边，如只要下边线写 `["bottom"]`；`fitWords: true` 使底色和边框只有文字那么宽，按 `textAlign` 居左、居中或居右，省略时与正文同宽；`basedOn` 指向另一种样式，省略的项从它继承。某一种题的样式写在全部题目的样式之后，只覆盖它写到的项。`q.1` 和 `q.1.stem` 等只管普通题，其他种类不跟随；没有这些键时普通题就用 `q.stem` 等全部题目的样式。

段落或标题的制表位写在它自己的 `attrs.tabStops` 上，使文字中的制表符（`\t`）对齐到固定位置，例如 `[{ "positionPt": 100 }, { "positionPt": 220, "align": "center" }, { "positionPt": 400, "align": "right" }]`。`positionPt` 从段落左边缘量起，不受左缩进和首行缩进影响，题干从题号所在的一栏量起。制表位按从小到大排列，最多 32 个。`align` 省略时制表符后的文字从这里开始，`center` 以这里为中心，`right` 到这里结束。

制表符对齐到后面第一个可用的制表位，没有可用的制表位时留两个字的空隙。段落居中或右对齐时，所有制表位暂停使用。分栏或调整右缩进后，超出当前行右边界的制表位暂停使用。保存时保留这些位置和对齐方式，恢复原来的排版后重新生效。不认识 `tabStops` 的应用把制表符显示成普通空隙，保存时应保留这个属性。

段落和独立公式可用 `attrs.alignEquals` 标明一组按等号对齐的计算步骤。`"start"` 开始一组，后面以等号等关系符开头的步骤自动跟随。等号左侧另有算式的行用 `"with"` 加入这一组。只选中前几步时，末行用 `"last"` 表示对齐到此为止。各组只在同一父节点内生效，跨页仍为同一组。排版时按实际字宽确定等号位置，保存时保留各行原有文字、公式和缩进，无需填入空格或制表符。

`strong` 与 `paragraphs` 并列，是正文和题目里加粗的字的样子：字体（`fontFamilies`）、颜色（`color`）、底色（`background`），以及 `fontWeight: "normal"`，即不加粗、只靠前几项区分。省略时只是加粗。标题和表头里的加粗不受影响。

题目的 `attrs.category` 是它的种类在文档里的位置（`1` 至 `20`）：省略或 `1` 是普通题，用全卷题号；`2` 默认是例题，`3` 默认是练习，`4` 起是另外加的种类，如变式、跟踪训练。`categories` 按位置（`"1"` 至 `"20"`）记每一种叫什么、怎么编号、画不画外框；列出的种类即使还没有题用到，也供老师选用。普通题以外的种类各自编号，不占全卷题号：例题印作例1、例2，普通题仍从 1 起连续编号。

- `kind` 是这一种的名称（1 至 20 个字），如“例题”“跟踪训练”。省略时由前缀得出：前缀是“例”的叫例题，其余叫它的前缀，如“典例”；改了或去掉前缀的种类写上 `kind`，名称不变。
- `appliesTo` 用在模板里，是这一类样式给哪些名称的题用，写法和选取次序与框样式相同，见[框](#框)中的“种类与样式”。省略时例题和练习各有一组常用的词（例；练、变、跟踪、巩固、检测等）；都不符合的种类用一类（普通题）的样子。

编号的写法都可选。普通题（`"1"`）只用其中的 `numberLook`、`color`、`labelColor` 和 `words`，它的题号仍与全卷连续编号，印作 1、2，没有前缀和【】；这几项省略时用全卷的题号写法。其余各项只对普通题以外的种类有效：

- `label` 是数字前的前缀，省略时第 2 种为“例”，第 3 种为“练习”，其余只印数字；写成空串则只印数字。前缀属于文档：给已有的文档换模板不改变它，从模板新建的文档才带上模板的前缀。
- `numberStyle` 是数字的写法：全卷题号的 `plain`（默认）、`dot`、`comma`、`paren`、`circle`，汉字的 `chinese`（例一），或 `sub`：接着前面最近一道写法不是 `sub` 的别种题目编号，写作变式1-1、变式1-2，换了一道才从 1 数起。
- `brackets: true` 用【】括起前缀和数字，写作【例1】。
- `color`、`labelColor` 是数字和前缀的颜色，省略时用全卷题号的颜色。
- `numberLook` 把题号画成一块：`filled` 色块、`pill` 胶囊是一种颜色的底上白字；`duo` 双色是前缀在底色上、数字在白底上，外加一圈边；`slash` 斜标是前缀和数字各在一种颜色上，中间斜着分开；`outline` 描边是一圈边。省略时题号是文字。画成一块的题号不加【】；颜色省略时用设计 CSS 的 `--design-primary`，斜标的数字用 `--design-secondary`。
- `words` 是题号自己的字体（`fontFamilies`）、字号（`fontSizePt`）、粗细（`fontWeight`）和斜体（`italic`），省略的项照题号原来的样子。

`solutionFill` 是这一种题的答案和解析铺的底色，盖过答案解析样式的底色，普通题也可以有。`solutionSpacePt` 是这一种题的答案解析与题目之间的距离，0 至 72 磅，省略时用应用的间距。`groundScope: "asked"` 使这一种题整道的底色（`q.N` 的 `background`）只铺在题干和选项（题组是材料和小题）下面，不铺到答案和解析，左右按 `paddingPt` 伸出文字之外；另画了边框时不起作用，省略时铺满整道题。

`boxStyleRef` 是这一种题的外框，写 `appearance.boxStyles` 中的一种样式名：这一种的每道题外各画一个框，框的标题处只印题目自己的小标题（`attrs.title`），题号照常写在题干前。省略时不画框。

`spaceBeforePt` 是题间距，即这一种每道题前留出的空，单位磅（0 至 144）。普通题的是全卷的题间距，别的种类省略时跟它；都省略时用应用的 6 磅。普通题要有只属于自己的题间距时写在 `"1"` 的 `apart.spaceBeforePt` 中，其他种类不跟随；`apart` 可以是空对象，表示普通题的文字和题间距已与全部题目的分开，之后在界面上修改普通题时写入 `q.1` 等键和 `apart`。这段空留在上一段末尾，题目换到下一页时不带到页首。

普通题以外的题目写成固定题号时，只写数字的（`5`、`(5)`）按这一种的写法印出，写作例5；以数字开头的补上前缀，`5A` 印作例5A；带自己文字的（`例题5`）照原样印出。

ChalkLee 0.6 及之前按标题编号的框（例1）读入时，框连同题号成为这一种题的外框和题号；只把题号画成徽标、没有边框的，成为这一种题号的 `numberLook`。

文档换模板时按名称对应：每一种题按 `kind` 和模板的 `appliesTo` 找到一类样式，用它的题号样子、数字写法、【】、外框和各项 `q.*` 样式；名称、前缀和接着前一种题编号的写法（`sub`）留在文档里。题目插进别的文档时也按名称对应，那份文档没有的种类在它的 `categories` 中新加一种。

## 导出 Word

导出的 Word 按常见 Word 试卷的写法排成普通段落，便于继续编辑，也能转换回 ChalkLee：

- 题号后接制表符，题干折行后与题号后的文字对齐。选项按在 Word 中的实际宽度每行排四个、两个或一个，用制表位对齐，不用表格；多段的选项各占一段，选项字母悬挂在前。
- 答案和解析写在题目下方，以【答案】【解析】开头，标签名随文档的答案和解析样式；带 `origin: "ai"` 的写作【答案（AI）】【解析（AI）】。题组的答案写在一个标签后，各自以小题题号开头，都很短时合成一行，如“【答案】(1) A　(2) C”。导出时选了备注，备注以【备注】开头。
- 题目、选项、答案和解析的段落分别使用段落样式“题目”（`ChalkLeeQuestion`）、“选项”（`ChalkLeeOption`）、“答案解析”（`ChalkLeeSolution`）。它们与正文外观相同，用于整批修改和识别结构。
- 有边框、底色或上下线的框是单格表格；只给例题编号的框不加表格，标题写在第一行开头。框样式里写了 `text` 的，框里的段落用它自己的段落样式。
- 不画边框的分栏框是 Word 中单独的一节，按它的栏数分栏，前后用连续分节符隔开，仍在同一页继续；有边框的框在 Word 中不分栏。分隔线写作 Word 的“分隔线”，Word 只画细实线。
- 文字绕排的图片浮在文字旁，图片比旁边的文字高时，后面的内容从图片下方开始。两道题并排的题图放在后一题的选项下方，下面写“第 2 题图”这样的图名。
- 转换这样的 Word 时，【答案（AI）】【解析（AI）】读回为 `origin: "ai"`，【备注】读回为题目备注。

## 兼容与演进

容器格式版本 `0.1` 和文档结构版本 `chalklee/0.3` 保持不变：已发布的 ChalkLee 只打开这两个版本，改动版本号会让它们打不开新文件。格式按以下规则扩展：

- 新内容以可选字段加入，省略时显示和行为与加入前相同。已有字段不改名、不改含义，取值范围只放宽、不收窄。
- 读取方保留不认识的内容：节点和标记上不认识的属性，以及文档、样式、元数据和来源记录中不认识的字段，保存时原样写回；其中 `assetId` 引用的资源也一起保留。
- 遇到不认识的节点或标记类型时，读取方仍可以读出文字用于搜索和预览，但不打开编辑，并提示更新 ChalkLee，以免编辑器漏掉这部分内容后保存。题库中这样的题只显示文字。
- 旧版本忽略后会显示错误、或保存时会改坏内容的新能力，在清单的 `requires` 中写明，如 `"requires": ["roman-numbering"]`。读取方遇到不认识的名称时拒绝打开文件。目前定义的名称有 `answer-space-after-options`（选项下供学生书写的行，见[题目结构](#题目结构)）、`question-number-start`（从某道题起重新编号的 `number.start`）、`image-text`（[图中文字和公式](#图中文字和公式)）、`nested-tables`（[单元格中的表格](#表格)）、`column-start`（从某一栏开始的 `pageBreak`，见[分栏](#分栏)）、`hidden-page-decorations`（隐藏[页面装饰](#页面装饰)）和 `long-titles`（[标题中的公式](#标题中的公式)原文超过纯文字上限），文档都没有用到时省略 `requires`。
- ChalkLee 0.3.1 及以前的版本还不按这些规则读取：保存时会去掉不认识的属性，遇到不认识的节点类型会把文档显示为空白，也不检查 `requires`。在多数老师更新之前，新能力尽量以属性加入，不新增节点类型。

## 新字段的写法

新增字段沿用以下约定，已有字段保持原样：

- 长度、间距和字号以磅为单位，字段名以 `Pt` 结尾；比例写成 0–1 的小数。已有的 `widthPercent`（10–100）和锚点的 `box`（0–1000）是例外。
- `label` 只指印出的标号，如选项字母、题号和空的标号；标题用 `title`。已有的 `frame.label`、框的 `attrs.label` 和答案解析样式的 `label` 表示标题，保持原名。
- 开关省略时为关闭，只写 `true`；需要区分“关掉了”和“没设置过”时才写 `false`，如 `frame.numbered`。
- 省略表示使用标准样式或不显示，并在说明中写清。空对象 `{}` 不表示另一种含义，已有的 `headerFooter: {}` 和 `cover: {}` 是例外。
- 引用打包资源的字段一律叫 `assetId`，读取方据此保留它引用的资源。
- 颜色写成 `#RRGGBB`，字体写成 `fontFamilies` 数组（`textStyle` 的 `fontFamily` 除外）。
- 字体列表里英文字体在前、中文字体在后，字母和数字用前者，汉字用后者；只写中文字体时，字母和数字用文档的英文字体。字母和数字也用中文字体时，在英文字体的位置写 `ChalkLee Same As Chinese`，如 `["ChalkLee Same As Chinese", "Kaiti SC", "KaiTi", "serif"]`；`textStyle` 的 `fontFamily` 里单独写它，表示用周围文字的中文字体。它不是真的字体，按 CSS 显示时自然落到后面的中文字体。
- 大段的图形或样式表存为 `assets/` 中的资源，用 `assetId` 引用，不写进 `document.json`。
- 字段同时加入[文档 Schema](../packages/format/schema/document.schema.json)和[类型定义](../packages/format/src/types.ts)，[一致性测试](../packages/format/src/schemaTypes.test.ts)检查两者的取值是否相同。

## 附录：旧文件的读取

读取时把旧文件中的写法换成现在的写法，保存时只写现在的写法。实现见[旧文件的读取](../packages/format/src/legacy.ts)。

- `chalklee/0.2` 的文件保存了所有样式项，仍然可以读取。其中与 0.2 时新文档默认值相同的项视为从未改过，下次保存时去掉，并写为 `chalklee/0.3`。因此标准样式改变时，这类文档的版面可能略有变化，例如分页位置移动一行。
- ChalkLee 0.4 以前的文档还带 `attrs.kind`，记录题目怎样作答。ChalkLee 读取这样的文件时把它换成题型：只有它比标题和题目结构多说了什么（如“选择题”标题下的单选题、多选题，没有标题的作文）才写进 `typeName`，然后去掉 `kind`，保存后文件里就没有了。
- 2026 年 10 月 24 日以前的 `answerLines` 只用 `attrs.count` 记行数，读取时换成同样多的空行。
- 2026 年 11 月以前转换的文档把 `["Times New Roman", "Songti SC", "SimSun", "serif"]` 存为正文字体，表示当时的标准字体，读取时去掉，改用标准样式。
- 开发版写入的 `appearance.sealingLine` 不再属于格式，读取时去掉。
- 题干中填空线的 `attrs.answer` 原样保留，供还原文字使用。题目的答案写在 `questionAnswer` 中。
