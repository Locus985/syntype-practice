<script setup lang="ts">
/** 使用说明（静态页面） */
import AppIcon from '@/components/AppIcon.vue'
import { DEFAULT_SHORTCUTS } from '@/types'
</script>

<template>
  <div class="page page-narrow guide-page">
    <div class="guide-hero">
      <span class="tag tag-primary">使用说明</span>
      <h1>SynType 怎么用</h1>
      <p class="muted">
        一句话：<b>看到考点词，先自己写出它的高频替换词，再看答案。</b>
        它练的是“同义替换”（比如 relieve → ease / alleviate / reduce），不是让你拼写考点词本身。
      </p>
    </div>

    <section class="card card-pad g-section">
      <h2><span class="g-num">1</span> 三步开始</h2>
      <ol class="g-list">
        <li><b>首页选范围</b>：默认已经选中内置的「同义替换高频词库」（86 条，另有 16 条演示词典），词典、分类（阅读 / 听力 / 阅读与听力）、频率都可以再筛；再选“智能模式”或“自由模式”。</li>
        <li><b>开始学习</b>：推荐直接点“开始一轮学习”，同一批词按 跟写 → 默写 → 听写 → 复习 四个板块依次过一遍；只想单练某一种提示方式，再到“练习模式”里选跟写 / 听写 / 自测 / 默写。</li>
        <li><b>写替换词，按 Enter</b>：没命中就按 Enter 看答案、全部替换词和例句，再按 Enter 进入下一题。答错的词都会进错词本；单模式练习和一轮学习的「复习」板块会当场重新排队重练，一轮学习的前三个板块则留到「复习」板块整组优先重考。</li>
      </ol>
      <p class="muted small" style="margin-top: 10px">
        想拿词库文件：首页右侧“快捷入口 → 同义替换词库文件”可以下载 Excel / CSV / JSON 三份（86 条，格式与导入模板一致，下载后能直接再导入本工具）。
      </p>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">2</span> 一轮学习：跟写 → 默写 → 听写 → 复习</h2>
      <p class="muted small" style="margin-bottom: 10px">
        照着 TypeWords 的拼写单词流程做的：屏幕中央一次只放一个词，右侧词表按考点词分组，底部显示当前板块与进度。<b>同一个考点词的全部替换词排成一组、连着练完再进下一个考点词</b>；答题就在屏幕中央那一行大字母上直接打字，不再另开拼写框。
      </p>
      <div class="table-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>板块</th>
              <th>屏幕中央显示什么</th>
              <th>你要写什么</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><b>① 跟写</b></td>
              <td>一个替换词用灰色大字显示（上方标考点词、释义和“第几个替换词”）</td>
              <td>直接在那一行字母上敲：打对的字母原地变绿，打错的变红（只认显示的那个词）</td>
            </tr>
            <tr>
              <td><b>② 默写</b></td>
              <td>考点词大字 + 中文释义，全部替换词隐藏</td>
              <td>在考点词下面直接写任意一个被词库接受的替换词；设置里开了“必须写出全部替换词”时，按顺序逐个写，用与字母数相同的下划线占位</td>
            </tr>
            <tr>
              <td><b>③ 听写</b></td>
              <td>大喇叭 + 下划线占位（每个字母一条），考点词和释义保留用来定位</td>
              <td>听发音写出那个替换词（下划线字母数就是它的长度；点喇叭可重播，不影响判分）</td>
            </tr>
            <tr>
              <td><b>④ 复习</b></td>
              <td>三种提示轮流出题：跟写 → 默写 → 听写循环；前三个板块答错或跳过的考点词整组排在最前面</td>
              <td>跟着当前提示写；答错的题当场重新排队，带“重练”标记、按原来的提示方式再考一次</td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul class="g-list" style="margin-top: 10px">
        <li><b>替换词成组连续练</b>：跟写、听写把每组里每个替换词逐个过一遍，顺序就是词库里它们的顺序，不会跳过也不会按作答次数轮换。</li>
        <li><b>开始前自选「一次学习多少个」</b>：选好词典后，「练习范围」卡片里直接填「一次学习多少个（考点词）」（1~100，默认 5，旁边有 5/10/20/30 快捷数字）。按考点词个数算：例如选 8 个考点词、每个 4 个替换词，跟写和听写就是各 32 题。首页自由模式还能切换“第 N 组”。设置页的“一轮学习每组考点词数”和这里是同一个设置，会同步保存。</li>
        <li><b>开始前自选「复习多少倍」</b>：同一个位置选复习倍数（0~10，默认 1）。意思是正篇（跟写 → 默写 → 听写）学完后，把这批词<b>整批再重复复习几遍</b>：选 2 倍就是「学 1 遍 + 复习 2 遍，共过 3 遍」。多遍复习时每一遍都是独立环节（显示为「复习第1遍」「复习第2遍」），各自有一页结算、在结果页各占一行；每遍都覆盖本轮全部替换词，之前错过/跳过的考点词仍排在前面；第 2 遍的提示轮换从默写开始、第 3 遍从听写开始，避免每遍提示位置一模一样。选 <b>0 倍</b>则不安排整批复习，听写结束直接进本轮结果页。刷新或重启浏览器后，你选的个数和倍数仍然保留。</li>
        <li><b>右侧词表按组显示</b>：组头是考点词和释义，下面缩进列出它全部替换词；写对一个就打一个勾、写错标叉。默写“任意一个”答对时，只给你命中的那一个替换词打勾。</li>
        <li><b>随机顺序只打乱“组”</b>：开启随机顺序后，打乱的是考点词组之间的先后，同一组内的替换词仍然连着出。</li>
        <li>前三个板块每道题只过一遍：答错的题不在本板块重来，而是记入错词本、对应考点词整组排进最后的「复习」板块优先重考。跳过的题会排到本板块末尾再出现。</li>
        <li>每个环节走完有一页结算（首次命中 / 未命中 / 跳过 / 作答次数 / 用时），然后进入下一环节；“作答次数”只算真正提交了答案的次数，按 Tab 跳过不计。所有环节（含全部复习遍数）都走完，才进入本轮结果页并生成完整学习报告。点「再来一轮 / 下一组 / 只练本轮错词」也会沿用你选的个数和复习倍数。</li>
        <li><b>中途退出不算完成、下次接着学</b>：学习过程中你的进度会自动存在本机浏览器里（每答一题、每次跳题、切换环节都会存，另有定时兜底）。没学完就点「保存并退出」、左上角返回、直接刷新或直接关页面，<b>都不算完成一轮，也不会生成学习报告</b>。下次打开首页会出现「有一轮学习还没学完」卡片，点<b>「接着上次继续学」</b>就回到退出前的环节、题目和作答进度；中途离开的时间不会算进学习用时。若直接在学习页刷新网址，也会自动接着学。首页点「开始新一轮学习」时会先询问是否覆盖旧进度；也可以点卡片里的「放弃这份进度」。</li>
        <li><b>完整学习报告与自动保存</b>：完整走完全部环节后，结果页就是这一轮的完整学习报告（首次命中 / 未命中 / 首次正确率 / 总作答次数 / 总用时、各板块与各遍复习逐行表现、本轮没写对过的词）。默认开启「自动保存学习报告」，完整报告会自动存进顶部导航<b>「学习报告」</b>页，以后随时能点开看（刷新结果页也不会丢）。在「设置 → 练习 → 自动保存学习报告」关掉它后，整轮走完仍会在结果页显示报告，但<b>不会自动存进报告列表</b>，可以在结果页手动点<b>「保存这份学习报告」</b>。</li>
        <li>结果页可以：<b>只练本轮错词</b>（只拿没写对过的考点词整组再走一遍）、<b>再来一轮</b>（同样的词重新走一遍全部环节）、<b>下一组</b>、查看学习报告或返回首页。</li>
        <li>每答一次都会记入学习记录：答错进错词本、答对推进复习间隔，和单模式练习共用同一套进度。注意错词本的移出规则：答错进错词本后，若接着连续答对 2 次（例如后面的替换词都写对了）会自动移出，这是原有规则。</li>
      </ul>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">3</span> 四种练习模式</h2>
      <div class="table-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>模式</th>
              <th>题目显示什么</th>
              <th>你要写什么</th>
              <th>适合什么时候用</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><b>跟写</b></td>
              <td>考点词 + 中文释义 + <b>全部替换词</b></td>
              <td>照着写出任意一个替换词</td>
              <td>第一次接触这组替换，先熟悉拼写</td>
            </tr>
            <tr>
              <td><b>听写</b></td>
              <td>只朗读考点词发音（隐藏单词文本），保留中文释义</td>
              <td>根据听到的考点词写出它的替换词</td>
              <td>练听力反应：听到原词能立刻想到替换表达</td>
            </tr>
            <tr>
              <td><b>自测（默认）</b></td>
              <td>只显示考点词 + 中文释义，<b>隐藏全部替换词</b></td>
              <td>写出任意一个被词库接受的替换词或短语</td>
              <td>日常主练：检验自己“能不能想起来”</td>
            </tr>
            <tr>
              <td><b>默写</b></td>
              <td>考点词 + 中文释义</td>
              <td>默认：写出任意一个替换词即通过；开启设置“必须写出全部替换词”后，按顺序逐个填空，全对才算通过</td>
              <td>想彻底背熟一组的全部替换表达时</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="g-note">
        <AppIcon name="info" :size="14" /> 听写模式依赖浏览器的“语音合成”功能。如果当前浏览器不支持，会自动改为显示考点词文本并提示，不影响继续练习。
      </p>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">4</span> 智能模式与自由模式</h2>
      <ul class="g-list">
        <li>
          <b>智能模式</b>：系统按你的答题记录选词，一次取一章（默认 20 个）。优先顺序是：错词本里没掌握的词 → 到期的复习词 → 从没练过的新词 → 已学但还没到期的词凑数。已标记“已掌握”的词会跳过。
        </li>
        <li>
          <b>自由模式</b>：不按记忆节奏安排，按词库顺序把词切成若干章（每章数量在设置里改），你自己选第几章练。
        </li>
        <li>
          两种模式都支持“顺序 / 随机”出题（设置里的“随机顺序”），以及按阅读、听力、词典、频率筛选范围。
        </li>
      </ul>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">5</span> 答案是怎么判的</h2>
      <ul class="g-list">
        <li>一个考点词可以有多个替换词或短语，<b>写出任意一个</b>就算命中（默写“全部写出”模式除外）。</li>
        <li>判分前会统一处理：忽略大小写、首尾空格、多余空格，统一常见英文标点，忽略撇号（don't = dont），连字符当作空格（well-known = well known）。</li>
        <li><b>没有命中时，提示的是“未命中当前词库答案”</b>，不是说你写的表达在英语中绝对错误——只是它不在当前词库的预设答案里。你可以点“把我的答案加入可接受答案”，之后这个词就认它了。</li>
        <li>系统不会调用 AI 临时补充答案，也不会自动编造同义词。想要更多答案，就编辑词条或在导入词表里加。</li>
        <li>拼写提示会逐级揭示一个替换词的字母骨架；显示答案（Esc）在作答阶段使用，会按“未命中”处理并计入错词本；跳过（Tab）不记对错，词会排到本章队列末尾。</li>
      </ul>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">6</span> 错词本与复习节奏</h2>
      <ul class="g-list">
        <li><b>答错或未命中</b>的词自动进入错词本：单模式练习和一轮学习的「复习」板块会把它当场重新排队（至少隔一题再出现），直到你答对为止；一轮学习的跟写 / 默写 / 听写板块不重复，留到「复习」板块优先重考。</li>
        <li>答对后不会“一劳永逸”：系统按简化间隔重复安排下次复习——第一次答对 1 天后，之后依次约 2 天、4 天、7 天、15 天、30 天；答错则回退并回到错词本。</li>
        <li><b>连续答对 2 次</b>后自动移出错词本；也可以手动“移出错词本”或直接“标记已掌握”。</li>
        <li>“已掌握”的词之后的练习会跳过；到“错词本 → 已掌握”里可以取消标记。</li>
      </ul>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">7</span> 导入自己的词库</h2>
      <ol class="g-list">
        <li>在“词库”页点“下载模板”（或“导入词库”弹窗里下载 Excel / CSV 模板）。</li>
        <li>按模板填好词条。<b>必填列</b>：考点词、中文释义、高频替换词；<b>选填列</b>：分类、频率、英文例句、例句中文翻译、替换后例句、来源、备注。</li>
        <li>多个替换词用英文竖线 <code>|</code> 分隔，例如 <code>ease | alleviate | reduce</code>；短语直接用空格，例如 <code>due to | owing to</code>。</li>
        <li>回到“词库 → 导入词库”，选择或拖入 .xlsx / .xls / .csv / .json 文件。文件只在本机浏览器里解析，不会上传到任何服务器。</li>
        <li>先看预览：系统会告诉你识别到的表头、每一行是新增 / 重复 / 字段有误（精准到第几行、哪一列）。重复词可选“跳过 / 覆盖 / 合并替换词”。</li>
        <li>确认导入后，会报告成功、失败、跳过、合并各多少条。</li>
      </ol>
      <div class="table-wrap" style="margin-top: 12px">
        <table class="tbl">
          <thead>
            <tr>
              <th>列</th>
              <th>是否必填</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>考点词</td><td>必填</td><td>阅读 / 听力原文中出现的词或短语，如 relieve</td></tr>
            <tr><td>中文释义</td><td>必填</td><td>如 v. 缓解；减轻</td></tr>
            <tr><td>高频替换词</td><td>必填</td><td>多个答案用 <code>|</code> 分隔</td></tr>
            <tr><td>分类</td><td>选填</td><td>阅读 / 听力 / 阅读与听力；留空默认“阅读与听力”</td></tr>
            <tr><td>频率</td><td>选填</td><td>高频 / 中频 / 低频；可留空</td></tr>
            <tr><td>英文例句、例句中文翻译、替换后例句</td><td>选填</td><td>答题后展示，并可用于发音朗读</td></tr>
            <tr><td>来源、备注</td><td>选填</td><td>无法核实请留空，不要编造</td></tr>
          </tbody>
        </table>
      </div>
      <p class="g-note">
        <AppIcon name="info" :size="14" /> 表头可以用中文，也可以用常见英文（word / meaning / replacements / category / frequency / example 等）。无法核实的来源、频率请留空，系统不会替你补。
      </p>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">8</span> 快捷键（可在设置中修改）</h2>
      <div class="keys-grid">
        <div class="key-row"><kbd>Space</kbd><span>空格：提交答案 / 进入下一题 / 反馈阶段查看答案（固定；一轮学习中短语中间按空格仍会输入空格）</span></div>
        <div class="key-row"><kbd>Enter</kbd><span>提交答案 / 进入下一题 / 反馈阶段查看答案（固定，与空格等效）</span></div>
        <div class="key-row"><kbd>{{ DEFAULT_SHORTCUTS.skip }}</kbd><span>跳过当前词（不记对错，排到本章队尾）</span></div>
        <div class="key-row"><kbd>{{ DEFAULT_SHORTCUTS.showAnswer }}</kbd><span>显示答案</span></div>
        <div class="key-row"><kbd>{{ DEFAULT_SHORTCUTS.hint }}</kbd><span>拼写提示</span></div>
        <div class="key-row"><kbd>{{ DEFAULT_SHORTCUTS.favorite }}</kbd><span>收藏 / 取消收藏</span></div>
        <div class="key-row"><kbd>{{ DEFAULT_SHORTCUTS.mastered }}</kbd><span>标记 / 取消已掌握</span></div>
        <div class="key-row"><kbd>{{ DEFAULT_SHORTCUTS.speak }}</kbd><span>播放考点词发音</span></div>
      </div>
      <p class="g-note">
        <AppIcon name="info" :size="14" /> 在输入框里打字时，单字母 / 符号类快捷键不会触发，避免误操作；带 Ctrl、Alt 的组合键随时可用。
      </p>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">9</span> 数据存在哪、怎么备份</h2>
      <ul class="g-list">
        <li>词库、学习记录、设置、统计全部保存在<b>这台设备的当前浏览器</b>（IndexedDB 本地数据库），不需要登录，不上传服务器。</li>
        <li>刷新或关闭浏览器后再打开，数据还在；但清除浏览器“网站数据”、换浏览器或换设备后不会自动同步。</li>
        <li>到“设置 → 数据与备份 → 导出完整备份”，会得到一个 JSON 文件；在新设备上用“恢复备份”选它即可还原全部内容（含错词本、收藏、设置）。</li>
        <li>在“词库”页，还可以把词条导出成 Excel / CSV / JSON（导出的格式和导入模板一致，可以直接再导入）。</li>
      </ul>
    </section>

    <section class="card card-pad g-section">
      <h2><span class="g-num">10</span> 常见问题</h2>
      <details class="faq">
        <summary>为什么我写了一个对的同义词，却提示“未命中当前词库答案”？</summary>
        <p>判分只认当前词库预设的替换词 + 你手动追加过的可接受答案，不会自动判断“语义相近”。如果确认你的写法可用，答题后点“把我的答案加入可接受答案”即可。</p>
      </details>
      <details class="faq">
        <summary>听写模式没有声音？</summary>
        <p>听写用浏览器自带的语音合成（speechSynthesis）。请检查系统音量、浏览器是否静音，以及是否安装了英语语音包；若浏览器完全不支持，听写会自动改为显示考点词文本。也可以点卡片上的喇叭按几次重听。</p>
      </details>
      <details class="faq">
        <summary>为什么“下一章”之后还是出现了刚练过的词？</summary>
        <p>智能模式下，错词本里尚未连续答对 2 次的词会优先再次出现，这是有意设计的错词循环；想彻底跳过某个词，可以把它标记为“已掌握”。</p>
      </details>
      <details class="faq">
        <summary>演示词典是真题词库吗？</summary>
        <p>不是。内置的 16 个示例词条只是为了让你打开就能体验完整流程，备注里已标明“演示数据（非官方真题词库）”。请导入你自己整理或核实过的词表。</p>
      </details>
      <details class="faq">
        <summary>换电脑 / 换浏览器后数据不见了？</summary>
        <p>数据只存在本地浏览器里。在旧设备“导出完整备份”，在新设备“恢复备份”即可。建议养成定期导出备份的习惯。</p>
      </details>
    </section>

    <p class="guide-foot faint tiny">
      SynType 为独立项目，界面与交互参考开源项目 TypeWords（github.com/zyronon/TypeWords）的设计思路，并非 TypeWords 官方产品。
    </p>
  </div>
</template>

<style scoped>
.guide-hero {
  padding: 8px 0 6px;
  margin-bottom: 8px;
}
.guide-hero h1 {
  font-size: 28px;
  font-weight: 800;
  letter-spacing: -0.02em;
  margin: 8px 0 8px;
}
.guide-hero p {
  line-height: 1.75;
  max-width: 640px;
}
.g-section {
  margin-bottom: 14px;
  padding: 20px 22px;
}
.g-section h2 {
  font-size: 17px;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.g-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 8px;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 13px;
  font-weight: 800;
}
.g-list {
  margin: 0;
  padding-left: 20px;
  font-size: 14px;
  color: var(--text-2);
  line-height: 1.85;
}
.g-list b {
  color: var(--text);
}
.g-list li {
  margin-bottom: 4px;
}
.g-list code,
.g-section code {
  font-family: var(--mono);
  font-size: 12.5px;
  background: var(--surface-3);
  padding: 1px 6px;
  border-radius: 5px;
}
.g-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
  font-size: 12.5px;
  color: var(--text-2);
  background: var(--surface-2);
  border-radius: 10px;
  padding: 9px 12px;
  line-height: 1.65;
}
.g-note :deep(.app-icon) {
  margin-top: 3px;
  color: var(--primary);
  flex: none;
}
.g-section table code {
  white-space: nowrap;
}
.keys-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 18px;
}
.key-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13.5px;
  color: var(--text-2);
}
.key-row kbd {
  min-width: 48px;
  text-align: center;
  font-weight: 700;
  padding: 3px 9px;
}
.faq {
  border-top: 1px solid var(--border);
  padding: 10px 0;
  font-size: 14px;
}
.faq:first-of-type {
  border-top: none;
  padding-top: 2px;
}
.faq summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--text);
  line-height: 1.6;
}
.faq p {
  margin-top: 8px;
  color: var(--text-2);
  line-height: 1.75;
  font-size: 13.5px;
}
.guide-foot {
  text-align: center;
  margin-top: 18px;
  line-height: 1.7;
}
@media (max-width: 640px) {
  .keys-grid {
    grid-template-columns: 1fr;
  }
}
</style>
