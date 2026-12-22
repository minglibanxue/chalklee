# @chalklee/tikz

把一张 TikZ 图画成独立的 SVG，用于 ChalkLee 的题图。不依赖 TeX 和浏览器，不执行代码，也不读取文件；在主进程和界面中都能使用。对外接口见 `src/index.ts`。

```ts
const { svg, widthPt, heightPt, baselinePt } = renderTikz(source, { definitions });
```

`source` 是一张图：`tikzpicture` 环境、`\tikz` 命令，或展开后得到它们的宏。`definitions` 是这张图所在文档中的宏、颜色和 `\tikzset`。

返回值还有 `labels`，是图中标注的原文；`textPt` 是多数标注的字号（磅，没有标注时为 0）；`warnings` 是能画出来、但多半不是想要的效果的写法，带行号，目前有两种：`decorate` 加 `markings` 只画出记号、没有画线本身，以及 `-- (A)+(x,y)` 另起一点、没有连线。`tikzChanges(before, after)` 返回一张可以叠在新图上的 SVG：新加的部分用蓝色，删掉的用红色；看起来没有变化时返回 `null`。它按图形元素的位置比较，不受整张图大小变化的影响。前后层次变了，而且互相遮挡、颜色不同时，换了前后的部分也用蓝色标出；只是代码顺序不同、看起来一样时，不算变化。

## 逐处修改

`tikzParts(source, options)` 返回图中能单独修改的内容：每条线、多边形或折线中较长的一条边、每处文字，循环画出的也逐一列出。每一项有 `key`、种类 `kind`、所属图形 `shape`、路径 `path`、虚实、箭头、线宽、填充、文字原文 `words` 和轮廓 `outlines`。`tikzPoints` 返回有名字的点，`tikzLineWidth` 返回多数线条的宽度。坐标都以图的原点为准，单位是磅，y 轴向下；`renderTikz` 返回的 `origin` 是 `viewBox` 左上角在这套坐标中的位置。

`changeTikz(source, changes, options)` 一次做完几处修改，返回新的源码和改过、添上的各项的 `key`。只要有一处做不到，或者别的地方也会跟着变，就返回 `null`，一处都不改。

| `kind` | 作用 |
|---|---|
| `remove` | 删除；去掉图形的一条边时，其余的边留在原处 |
| `path` | 换成新的路径，如移动端点、改弯度、剪掉一截 |
| `look` | 改虚实、两端的箭头、线宽或填充 |
| `move`、`copy` | 移动，或在旁边再放一份 |
| `words` | 改文字 |
| `add` | 添一条线或一块填充；`behind` 把填充放在所有线条下面 |
| `label`、`dot` | 添一处文字或一个点 |

- 线宽、点的大小、箭头和字号没有给出时与图中已有的一致。落在已有点上的端点按点名写，其余按坐标写。
- 新加的内容不受图中裁剪的影响。
- 文字按平时的写法给出，如 `A1`、`30°`、`√3`、`x²`，写进源码时换成对应的公式，斜体或正体与图中其他标注一致；有画不出的字符时抛出 `TikzError`。

## 压线的字母

`renderTikz` 按 TikZ 的规则放置标注，不会自动避开线条。`clearTikzLabels(source, options)` 把压线的点名（如 `A`、`A_1`、`B'`）挪到点旁边最近的空处，用 `xshift`、`yshift` 写回源码并返回；`coveredTikzLabels(source, options)` 返回仍然压线的点名；`crowdedTikzLabels(source, options)` 返回所有压在线或别的文字上的标注原文，自己带填充底色的除外。标注完全位于一块不透明的填充之内时（如电表的圆），在这块填充之前画的线看不见，不算压线。`options` 应与绘图时相同。

- 只挪没有边框和底色、而且所标的点就在图线上的字母。角的编号、边长、图注等标注，位置本身就有含义，不挪。
- 字母要离自己的点比离别的点近，中间不能隔着不经过这个点的线，也不能移进或移出阴影，不能压到其他标注。找不到这样的空处时不挪。
- 每挪一个字母都重新画一遍；除了这个字母，只要有其他内容变化，就不采用。在源码中无法确定是哪个节点时（如字母写在循环里）也不挪。
- 有 `\clip` 或元素过多的图不处理；计算量和挪动次数都有上限。

## 缩小显示的图

图通常画得比显示时大，缩小后线条会变细。绘图时用两个倍数补回来，坐标和文字不受影响：

- `options.lineScale` 是线宽的倍数。不同来源的图线宽不同，用返回值 `lineWidthPt`（主要线条的宽度）算出倍数，可以让每张图的主要线条显示出来都是 `MAIN_LINE_PT`。网格和阴影线加起来可能比图形还长，强调用的短线可能更粗，所以主要线条是从最粗的往下数，累计占总长十分之一的那一档。
- `options.spacingScale` 是图缩小的倍数，用来放大虚线段长和填充花纹。
- 线条加粗多少，表示点的小圆就向外扩大多少，实心点不会被线盖住，空心点也不会被填满；显示时半径最多扩大到 1.4 磅，不按写法而按形状判断。
- `fitTikzLineScale(source, wanted, options)` 返回不超过 `wanted` 的倍数，使并排而不相接的线之间留有空隙，例如表示等长的两道短线、表示等角的两道弧。除非 `wanted` 小于 1，结果不会小于 1；线条太多、无法逐一比较时返回 1。

`clearTikzLabels`、`coveredTikzLabels`、`crowdedTikzLabels`、`tikzChanges` 和下面修改图形的函数也要传入绘图时的倍数。

## 要么画全，要么报错

遇到不支持的命令、选项、箭头、样式或字符时抛出 `TikzError`，写明是什么、在第几行、哪一句，不会跳过它继续画。新增写法时也要遵守：能识别但不起作用的选项，同样要报错。

## 支持的写法

- **命令**：`\draw`、`\fill`、`\filldraw`、`\shade`、`\shadedraw`、`\path`、`\pattern`、`\pic`（`angle` 和 `right angle`）、`\clip`、`\node`、`\coordinate`、`\useasboundingbox`，`scope` 环境，`\foreach`（包括 `...`、多个变量、`count`、`evaluate`、`remember`，也可写在路径中）。
- **坐标**：直角、极坐标和三维坐标，带单位的长度，`+`、`++`，`|-`、`-|`，节点的锚点，`([xshift=…]A)`，两直线的交点，以及 calc 的中点、定比分点、垂足、定长、旋转和加减。
- **路径**：线段、折线、贝塞尔曲线、`cycle`、`rectangle`、`circle`、`ellipse`、`arc`、`grid`、`plot`（坐标和函数，可加数据点、柱形、竖线、横线和阶梯线）、`parabola`、`sin`、`cos`、`let`、`to`（`out`／`in`／`bend`）、`edge`，以及路径上的节点。
- **样式**：颜色与混色（包括 `{rgb,255:red,…}`）、线性／径向／球面渐变（方向为 90 度的倍数）、线宽、双线、背景层（`on background layer`）、虚线、线头和拐角、圆角、透明度、8 种填充图案、坐标变换、常用箭头及其尺寸、`|<->|` 一类连写的箭头、节点形状（矩形、圆、椭圆、菱形、正多边形）、相对定位、`label`，以及带一个参数的自定义样式。
- **装饰**：大括号、弹簧（`coil`）、波浪（`snake`）、锯齿（`zigzag`）、斜线（`border`）、刻度（`ticks`），以及沿路径的箭头和记号（`markings`，常与 `postaction` 合用）。大括号只用于直线。
- **宏**：`\newcommand`、`\def`、`\edef`、`\gdef`、`\let`、`\global`，`\pgfmathsetmacro` 等计算命令，以及 `\ifnum`、`\ifx`、`\ifodd`。`\ifx` 不比较宏是否为 `\long`，与新版 LaTeX 对不带参数的 `\newcommand` 的处理一致。
- **标注**：文字、常用公式（上下标、分式、根号、上划线、向量、括号、希腊字母和常用符号、求和与积分、方程组）、化学式（`\ce`）和条件箭头、上下标字符（`H₂O`、`m²`）、不画线的表格、字号、粗体、颜色、换行与对齐。没有自带轮廓的全角符号（如 ♀、Ⅱ、‰）和汉字一样，由系统字体显示。

不支持 pgfplots、tkz-euclide、circuitikz、chemfig 等宏包，`matrix`、`child`、`pin`、`name path`，以及上面没有列出的装饰、节点形状和 `pic`。

## 结果

- 箭头、大括号、平滑曲线、节点大小和间距等数值，是测量 TikZ 编译结果得到的，没有使用 PGF 的代码。`\foreach` 的循环次数按 TeX 的定点数计算，例如 `{0,0.1,...,1}` 到 0.9 为止；写出的值不带 TeX 的舍入误差。
- 默认字号为五号，各档字号和行距与 ctex 相同。
- 字母、数字和符号画成轮廓，在各平台上一致。汉字由系统宋体等字体显示，每个字单独定位；由于读不到系统字体的字形高度，汉字的上下位置可能与 TeX 差一两个像素。
- SVG 不引用外部内容，符合 `@chalklee/format` 对图形的要求。

## 上限

源码长度、展开次数、展开和复制的字符数、嵌套层数、列表项数、图形元素数和画布大小都有上限，超过后抛出 `TikzError`，避免来历不明的文件卡住应用。

## 字形

`src/glyphs.ts` 由 KaTeX 的字体生成，包含轮廓和尺寸数据。更新 KaTeX 或调整字符后运行：

```bash
npm run glyphs -w @chalklee/tikz
```

这些轮廓仍按 SIL Open Font License 1.1 授权，见 `glyphs-OFL.txt`。发布使用本包的应用时，需附上这份声明。

## 验证

```bash
npx vitest run packages/tikz
npm run typecheck -w @chalklee/tikz
```

测试使用合成图形，覆盖作图计算、宏与循环、标注、不支持的写法和各项上限。
