import { describe, expect, it } from "vitest";
import { automaticQuestionRegion, detectedPaperRegion, isQuestionRegion } from "./regions";

describe("exam geography", () => {
  it("prefers a citation, then the paper title, file name and nearest folder", () => {
    const path = "山东/北京/2024年杭州市中考数学试题.chalklee";
    expect(detectedPaperRegion("试卷", path, "2023 青岛一模")).toBe("山东/青岛");
    expect(detectedPaperRegion("试卷\n江苏省南京市2025届高三二模", path)).toBe("江苏/南京");
    expect(detectedPaperRegion("试卷", path)).toBe("浙江/杭州");
    expect(detectedPaperRegion("试卷", "山东/北京/期中.chalklee")).toBe("北京");
    expect(automaticQuestionRegion("2018 蛟川二模", "浙江/宁波")).toBe("浙江/宁波");
    expect(automaticQuestionRegion("2025 北京市朝阳区一模")).toBe("北京");
    expect(automaticQuestionRegion("2024 北京朝阳一模")).toBe("北京");
    expect(detectedPaperRegion("练习\n小明从北京出发，前往上海。", "杭州/试题.chalklee")).toBe("浙江/杭州");
    expect(automaticQuestionRegion("2024 吉林省吉林市中考")).toBe("吉林/吉林");
    expect(automaticQuestionRegion("2025 内蒙古自治区呼和浩特市中考")).toBe("内蒙古/呼和浩特");
    expect(isQuestionRegion("浙江/苏州")).toBe(false);
    expect(isQuestionRegion("浙江/杭州")).toBe(true);
  });

  it.each(["新高考Ⅰ卷", "新高考I卷", "新高考 I 卷", "新课标 II 卷", "新课标1卷", "新课标Ⅲ卷",
    "新高考I", "新高考 Ⅱ数学真题", "新课标１", "新高考一", "新高考2（浙江适用）"])(
    "keeps %s out of regional searches regardless of the paper or folder", name => {
      expect(automaticQuestionRegion("2025 " + name, "浙江/宁波")).toBeNull();
      expect(detectedPaperRegion("练习", "杭州/2025年" + name + ".chalklee")).toBeNull();
    }
  );

  it("does not treat a local mock exam or the first round of revision as a numbered paper", () => {
    expect(automaticQuestionRegion("新高考一模", "浙江/杭州")).toBe("浙江/杭州");
    expect(automaticQuestionRegion("新高考一轮复习", "上海")).toBe("上海");
    expect(automaticQuestionRegion("浙江省新高考二模")).toBe("浙江");
  });

  it("distinguishes abbreviated joint exams from local exams", () => {
    expect(automaticQuestionRegion("2025 江浙沪联考", "浙江/宁波")).toBeNull();
    expect(automaticQuestionRegion("京津冀三地联考", "北京")).toBeNull();
    expect(detectedPaperRegion("2025 川渝联考", "成都/练习.chalklee")).toBeNull();
    expect(automaticQuestionRegion("辽宁联考", "北京")).toBe("辽宁");
    expect(automaticQuestionRegion("校际联考", "浙江/宁波")).toBe("浙江/宁波");
    expect(automaticQuestionRegion("普通高等学校招生全国统一考试（北京卷）")).toBe("北京");
  });

  it("does not guess a city for joint papers or inherit a local folder for national papers", () => {
    expect(automaticQuestionRegion("上海、江苏联考", "广东")).toBeNull();
    expect(automaticQuestionRegion("杭州、宁波、温州联考")).toBe("浙江");
    expect(automaticQuestionRegion("2025 黑吉辽蒙四省联考", "辽宁")).toBeNull();
    expect(detectedPaperRegion("2025 全国甲卷", "南京/试题.chalklee")).toBeNull();
    expect(detectedPaperRegion("函数练习", "七年级/数学.chalklee")).toBeUndefined();
  });
});
