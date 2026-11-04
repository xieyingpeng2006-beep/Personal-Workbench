export const petAnim = (k: string) => `/whale/anim/${k}.webm`;

export interface ActionItem { name: string; line: string; video: string; loop?: boolean }

/* —— 右键「动作」清单（对齐设计文档 §4.4，video = 本地 webm 键名） —— */
export const CLICK_VIDEOS = ["click_hello", "click_angry", "click_shy"];
export const BASIC_ACTIONS: ActionItem[] = [
  { name: "待机", line: "呼…站好啦", video: "idle", loop: true },
  { name: "转向", line: "咦，那边有什么？", video: "turn" },
  { name: "点击回应", line: "哇，被戳到了！", video: "click_hello" },
  { name: "移动", line: "散步散步～", video: "move" },
];
export const ACTION_GROUPS: { group: string; items: ActionItem[] }[] = [
  { group: "小动作", items: [
    { name: "悠闲哼歌", line: "啦啦啦～♪", video: "act_hum" },
    { name: "超大伸懒腰", line: "唔啊——伸个懒腰～", video: "act_stretch" },
    { name: "原地敲击桌面互动", line: "哒哒哒，敲什么好呢", video: "act_knock" },
    { name: "原地重力下蹲压缩", line: "蹲一下，Q弹～", video: "act_squat" },
    { name: "哈欠连天", line: "哈啊……好困呀", video: "act_yawn" },
    { name: "原地小憩沉眠", line: "呼……呼……（睡了）", video: "act_sleep", loop: true },
    { name: "女仆屈膝礼仪", line: "主人好，鲸鱼娘随时待命♪", video: "act_bow" },
    { name: "被吓一跳", line: "呜哇！吓死我了！", video: "act_scared" },
    { name: "小幅度原地360度旋转展示", line: "转圈圈～", video: "act_spin" },
    { name: "偷吃零食被抓住", line: "唔、不是故意偷吃的啦！", video: "act_snack" },
    { name: "用鲸鱼尾巴拍打地面", line: "看我的鲸鱼尾！啪嗒！", video: "act_tail" },
    { name: "打瞌睡被惊醒", line: "唔！我没睡！", video: "act_wake" },
    { name: "照镜子", line: "今天的我也很可爱呢", video: "act_mirror" },
    { name: "整体换装试色", line: "换个颜色也不错？", video: "act_hue" },
  ]},
  { group: "玩耍", items: [{ name: "玩魔方", line: "这一面……马上就好！", video: "act_cube" }]},
  { group: "吃什么", items: [
    { name: "吃白饭", line: "白饭最棒了！", video: "eat_rice" },
    { name: "大口吃零食", line: "咔嚓咔嚓～", video: "eat_snack" },
    { name: "吃Token", line: "呜…吃 Token 会长胖的啦", video: "eat_token" },
    { name: "吃早餐", line: "早餐要好好吃哦", video: "eat_breakfast" },
    { name: "吃午餐", line: "午饭时间到！", video: "eat_lunch" },
    { name: "吃晚餐", line: "晚餐想吃红烧肉～", video: "eat_dinner" },
    { name: "吃冰淇淋融化", line: "啊、要化掉了啦！", video: "eat_icecream" },
    { name: "吃大闸蟹", line: "蟹蟹真好吃～", video: "eat_crab" },
    { name: "吃糖葫芦", line: "酸酸甜甜！", video: "eat_tanghulu" },
    { name: "吃长寿面", line: "祝主人长命百岁～", video: "eat_noodle" },
    { name: "吃西瓜", line: "夏天就该吃西瓜！", video: "eat_watermelon" },
  ]},
  { group: "时节", items: [
    { name: "被落叶淹没", line: "秋天的落叶好美呀", video: "fest_leaves" },
    { name: "中秋赏月吃月饼", line: "月饼分你一半～", video: "fest_mooncake" },
    { name: "堆雪人", line: "堆个鲸鱼雪人！", video: "fest_snowman" },
    { name: "放烟花", line: "砰——啪！好漂亮！", video: "fest_firework" },
    { name: "吃粽子", line: "甜粽子还是咸粽子？", video: "fest_zongzi" },
    { name: "吃年糕", line: "年年高升～", video: "fest_niangao" },
    { name: "吃青团", line: "春天味道的青团", video: "fest_qingtuan" },
    { name: "吃腊八粥", line: "暖暖的腊八粥～", video: "fest_laba" },
    { name: "吃重阳糕", line: "重阳节快乐！", video: "fest_chongyang" },
    { name: "收红包", line: "谢谢主人！压岁钱！", video: "fest_redpacket" },
    { name: "写福字", line: "福到了！", video: "fest_fu" },
    { name: "穿针乞巧", line: "七夕快乐～", video: "fest_qiqiao" },
    { name: "舞狮头", line: "咚咚锵！咚咚锵！", video: "fest_lion" },
    { name: "讨糖南瓜灯", line: "不给糖就捣蛋！", video: "fest_pumpkin" },
    { name: "插茱萸赏菊", line: "登高赏菊～", video: "fest_chrysanthemum" },
  ]},
  { group: "工作状态", items: [
    { name: "思考冒泡", line: "让我想想…", video: "ws_think" },
    { name: "伏案点按", line: "正在处理，稍等哦", video: "ws_work" },
    { name: "清点归档", line: "主人样子好乱，哼……我帮你整理啦。", video: "ws_organize" },
    { name: "原地踱步张望", line: "要选哪个呀？", video: "ws_wait" },
    { name: "翻找文书", line: "文件在哪呢……", video: "ws_work" },
    { name: "垂头叹气冒汗", line: "呜…好像出问题了", video: "ws_error" },
  ]},
];
export const WHISPERS = [
  "工作再忙，也要记得喝水哦～",
  "今天的你也很努力呢！",
  "唔…要不要休息一下下？",
  "有烦心事可以跟我说哦～",
  "鲸鱼尾今天也很灵活呢！啪嗒～",
  "数据都存好啦，放心～",
  "摸鱼是被允许的，偷偷的。",
  "主人主人，夸夸我！",
];
export const FESTIVALS: Record<string, { line: string; video: string }> = {
  "01-01": { line: "元旦快乐！新的一年也请多关照～", video: "fest_redpacket" },
  "05-01": { line: "劳动节！劳动最光荣～", video: "act_bow" },
  "06-01": { line: "儿童节…我也要零食！", video: "eat_snack" },
  "10-01": { line: "国庆快乐！给祖国妈妈庆生～", video: "fest_firework" },
  "12-25": { line: "圣诞快乐～袜子挂好了吗？", video: "fest_pumpkin" },
};

