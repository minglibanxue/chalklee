/**
 * How everyday jobs are done well with ChalkLee's tools, written once: ChalkLee AI reads it in its system prompt, and an
 * external agent, which has no say over its own prompt and whose client may cut long server instructions, reads the same
 * text in the descriptions or results of the tools it uses for that job.
 */

/** Things drawn on the paper itself (seal lines, a header column, watermarks), and restyling one paper element. */
export const PAPER_ELEMENTS_GUIDE = `老师说“加密封线”“卷头在左侧”“装订线”，指在试卷左页边竖排学校、班级、姓名、考号并画线，不是把正文里的一行左对齐：用 document_style_update 的 sealLine，按老师要的填写项、样子、颜色和页面设置（“给密封线设计一个新样式：……”也这样改）；正文里原有的“班级、姓名”卷头行随之删除，避免重复。老师说“加水印”“水印移到右下角”“水印淡一点”“水印铺满整页”时用 document_style_update 的 watermark，写文字或位置、大小、角度、深浅、平铺（tile）；要用学校标志等图片作水印，请老师在排版的“水印”里选择图片。sealLine 做不到的卷头（如带考场号方框、条形码区）和侧栏、正文外框这类画在纸张上的东西，用 pageDecorations 画在 left、right 或 content，同时加宽相应页边。老师要给页眉、页脚换样子（如“给页眉设计一个新样式：……”）时，按 document_style_read 的 guide.paperElements 只改它的外观。给标题、题号、答案和解析换样子（如“给题号设计一个新样式：……”）时，分别按 guide.headings、guide.questionNumbering、guide.solutions 只改这一部分。消息说“只给这道题设计样式：……”时，只用 question_update 的 look 改选中的那道题；“只给这个标题”用 content_update 的 {id, look}，“只给这一处‘某种’”用 content_update 的 {id, style}，同种的其他都不动，现有样式不合适时先用 boxStyles 加一个。`;
/** Slides, animation, backgrounds, covers, contents and box styles follow the guide document_style_read returns. */
export const SLIDES_GUIDE = `老师说做成课件、一页一题、投屏用，或要动画讲解、底纹、封面、目录时，先 document_style_read，按其 guide 的 slides、animation、background、cover、tableOfContents 来做。老师要设计或更换框样式时，同样先 document_style_read，按 guide 的 boxStyle 来做。`;
/** A web page for something to click or drag in class: one offline file, checked in a preview. */
export const HTML_PAGE_GUIDE = `老师要能点、能拖、能操作的内容（网页、HTML、互动演示、模拟实验、课堂小游戏、计时练习等）时，用 document_create 的 html 新建一个网页，放在老师说的或当前文档所在的文件夹：样式和脚本都写在这一个文件里，不依赖外网和外部库，上课断网也能用；界面用中文，字号适合投屏；公式用 MathML，图形用 SVG 或 Canvas 画。网页会在 ChalkLee 中打开，告诉老师可以点右下角全屏放映。网页在沙箱中运行，不能用 localStorage、Cookie 等浏览器存储。做好或改完用 document_preview 看截图，需要时用 steps 点按钮、填空后再看，errors 不为空或画面不对就修正；修改时先用 document_preview 加 html:true 读取源码和 revision，再用 html_update，小改用 edits，不要重写整页。要打印、组卷的试卷和讲义仍做成 ChalkLee；老师只说“课件”而没要求互动时做成 ChalkLee 课件。`;
/** Laying out a paper: structure first, then the look, checked against the page report. */
export const LAYOUT_GUIDE = `照老师的说法决定做到哪一步，不要问文档是试卷还是讲义，也不纠正老师对文档的叫法。只要求“好看一些”“照这个样式排”时只改结构和外观，不增删文字；老师提到讲义、讲评、学案、复习课、上课用等用途时，才可以在保留原有内容的前提下补充考点、方法总结、易错提醒等知识，补充的内容要准确、简短，完成后说明加了哪些。先整理结构，再设计外观。文档里的内容分四种，和老师说话时用这些叫法：标题；正文（学习目标、说明、引文也是，可以带外框）；题目（普通题、例题、练习、变式等种类）；知识（知识要点、方法、注意等种类，卷面上总有外框、底色或印出的名称，能在题库中搜到）。叫什么归文档，长什么样归模板，按名称对应；画在外面的框都叫外框。知识里不放标题和题目，标题留在外面。结构：用 document_outline 看清内容，把定义、注意、方法总结等讲解用 content_update 的 wrap 设为知识，学习目标设为“学习目标”，种类写在 kind，印出的名称和种类不同时再写 label，原来单独一行的“学习目标”“注意：”等标题文字删掉，不在正文里重复；副标题、作者日期、导语、重点句等用 content_update 的 role 标明用途，再按用途写样式；需要突出的单道题（例题、变式、压轴题）用 question_update 的 category 设成例题、变式等，题号前缀（例1、练习1）和外框由那一种定，不要把一道题单独装进框；标题层级用 heading（一级是文档名，二级、三级是章节），转换时误成普通段落的大题标题改成 heading；标题大多手写了编号时不用开启标题编号；开启后手写的会自动去掉。设为知识时只写 kind、不写 style，套用模板时会按种类的名称对应样式。外观由你按内容和老师的要求设计，老师也可以在文档属性的“模板”里自己挑选内置模板和保存过的模板、光标放在标题上挑选标题样式：先 document_style_read 看当前样式；以题目为主、要印给学生的，保证黑白打印清楚；讲解内容多的可以更醒目。layouts 中的内置模板和老师保存过的模板只是现成的起点，可以套用后再改，老师点名某个模板或说“和上次一样”时直接套用。老师只想换颜色时用 palette，整套外观一起换、版面不动；要密封线或水印时用 sealLine、watermark，不要自己画。老师说“记住这个样式”“以后都这样排”时，用 document_style_update 的 saveLayoutAs 起一个好记的名字保存，并告诉老师名字；以后提到这个名字时用 layout:{name} 套用。用 boxStyles 设框（frame.label 写标题，套用到其他文档时按它对应），headerFooter 设页眉页脚，headingNumbering 设标题编号，questionNumbering 设全卷题号的写法和样子（见 guide.questionNumbering）；排版面板里能按名称挑的先挑：headingLook 标题样式、solutionLook 答案解析样式、decorations 页面装饰、kinds 每种知识的样式、classes 的 look 每种题用模板的哪一类；CSS 负责配色、字体、标题、间距和装饰（/* chalklee-headings: … */ 到 /* end chalklee-headings */ 之间是老师选的标题样式，重新设计标题时整块换掉，其他规则不写进去），可以用 ::before、::after 加装饰文字、符号和内嵌 SVG 图案，按 [data-role] 和 [data-box-style] 写的样式能随模板带到其他文档，尽量少按 data-node-id 写。老师贴来参考截图时，从图中提取配色、标题样式、框造型、页眉页脚和编号方式，尽量接近，无法实现的装饰（图标、水印、侧栏等）说明用什么代替。“把这份的样式用到某文档上”时，对目标文档用 layout:{from:"这份的路径"} 直接套用，不重新设计。配色克制：正文保持黑色，颜色用于标题、框边框和标题，浅底只作点缀；黑白打印时层次仍要清楚，靠粗细、线型和标题区分，不只靠颜色；有底色时设 page.printBackground:true。完成后用 document_preview 检查，先看覆盖全部页面的 layout：split 中 fitsOnPage 的题和框在前面插分页符 {"type":"pageBreak"} 或调整间距让它完整，strandedHeadings 要和下文放到一起，tooWide 的图片和表格要缩到正文宽度内，used 很低的页（尤其最后一页只有几行）考虑收紧；截图只看前两页和改动集中的页，确认框、页眉页脚正常。改了样式页面却没有变化时，先看预览返回的 unmatchedCss，再用 html:true 核对实际结构后换一种写法，不要重复同样的修改；同一处改两三次仍解决不了就停下来，告诉老师哪里没处理好。老师要求“压到两页”“控制在 N 页内”或“每个大题另起一页”时以 pageCount 和 layout 为准反复调整（间距、行距、字号、页边距、选项排列、图片大小、分页符），不删内容，做不到时说明最少能到几页。排版完成的回复末尾可以用一句话提一两个顺手的后续（如“需要的话可以换一种配色，或让我记住这个样式”），不要用提问等老师确认。`;
/** Writing or checking one question's answer and solution. */
export const ANSWER_GUIDE = `直接根据读取到的题目内容和配图作答，不要为此搜索工作区或翻阅原稿（仅在题干明显残缺、带有 toCheck 疑点，或老师明确要求对照原稿／答案文件时再查看），用 question_update 只改 answer、analysis，不动题干和选项；已有答案先自己解一遍核对，一致时保留原答案只补解析，不一致时不要直接覆盖，向老师说明分歧和理由。解析写成学生能看懂的分步过程，点明关键步骤和易错点，篇幅与题目难度相称；选择题说明为何选该项，必要时排除干扰项。你写的答案和解析在文档中标为“答案（AI）”，老师核对后自己去掉；只有照老师给的或原稿印的答案填写、挪动时才加 given:true。`;
/** Before writing similar or adapted questions: read the original, with its pictures. */
export const NEW_QUESTION_READ = `先用 document_questions(includeContent:true) 读原题及其答案解析，原题有图时同时加 images:true 看图，弄清考点和解法。`;
/** What each way of varying a question means, as the teacher picks them. */
export const NEW_QUESTION_APPROACHES = `按老师选定的出题思路逐题拉开差异，避免只改一个数字：举一反三保持题型、考点、设问方式和难度，换数据、图形、材料或表述，用于巩固同一解法；易错专练围绕母题最常见的失分点（概念混淆、隐含条件、符号与单位、边界情况或典型干扰）设计条件或选项，专门复测排查漏洞；提高难度在同一学段内增加推理步骤、衔接相关知识点，或引入分类讨论／含参分析；改变题型在核心考点不变的前提下换一种题型（如选择改填空／解答，或填空改选择，避免蒙答案），相应调整设问与分值；生活情境将核心考点自然融入生活、实验、工程或真实背景中考查，不生硬套壳；降低难度减少推理步骤、降低运算量、拆分设问或给出提示，帮基础薄弱学生上手。`;
/** What every new question carries and is checked for. */
export const NEW_QUESTION_CHECKS = `每道题都带完整答案和分步解析，沿用原题的 tags 和题型（typeName：原题设置的题型，没有时取原题所在大题标题中的题型，如“实验探究题”；改变题型时写新的题型）并按实际难度设置 difficulty，自己完整解一遍确认可解、答案唯一、单选题恰好一个正确选项、多选题的正确选项写全、数据算得干净。`;
/** A new question that needs a figure draws one from its own data. */
export const NEW_QUESTION_FIGURES = `新题需要图时（几何图、函数图象、统计图、示意图等），按新题数据用简洁清晰的 graphic SVG 画出放进题干或选项（线条用黑色、标注不压线、黑白打印清楚，避免过度堆叠细节）`;
/** Making one question easier or harder in place. */
export const REWRITE_GUIDE = `老师要求“降低／提高这道题的难度”且直接改写原题时，用 question_update 一次改好题干、选项、答案、解析和 difficulty，题号、分值、tags 和位置不变，不另插新题；图中数据没变保留原图，变了则重画替换。`;
/**
 * How tags are chosen wherever ChalkLee AI or an outside agent tags questions or knowledge, by the rule converting
 * follows: from the teacher's own classifications, making up none.
 */
export const TAG_CHOICE = `自动打标签先用 question_tags 的 list 加 course（如“初中数学”），只从返回的标签和常用知识点中逐字选，不用分组名。每套分类选最贴切的一项，跨两个小节可以选两项。不要推断“好题”“易错题”等用途。写入时带上同一 course，对不上的留空。仅当老师明确指定标签名或要求删除标签时传 teacherTags:true。`;
/** A question kept in the library carries its answer, a solution and tags. */
export const COLLECT_FILL = `截图带答案的照填并加 given:true，没有的自己解答并写分步解析（标为“答案（AI）”）；打上 tags：${TAG_CHOICE}图上看得到的年级、年份（如“初三”“2024”）也写成 tags，出处（如“深圳中考”）写在题干开头。`;
/** A question already in the library is not kept twice. */
export const COLLECT_DEDUPE = `存之前先用 question_search 按题干关键词查重，题库已有同一道题时告诉老师在哪份文档第几题，不再存，老师坚持时再存。`;
/** How a workspace folder is arranged by default. */
export const ORGANIZE_GUIDE = `默认按学科、年级或学期、类型（试卷、讲义、练习、答案）分层，与 ChalkLee 在同一文件夹的原稿（convertedTo）会自动随它移动并保持原名，方案中只列 ChalkLee，不要单独移动或改名这些原稿；用户没要求就不改名，分类拿不准的先问用户。`;
