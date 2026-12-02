import { describe, expect, it } from "vitest";
import { conversionFailureText, conversionServiceProblem, isTransientImportFailure } from "./failure";

describe("conversion failures", () => {
  it("tells what only the teacher can fix apart from what may pass by itself", () => {
    expect(conversionServiceProblem('402: {"message":"Insufficient Balance (request_id: c21c)","type":"insufficient_balance_error"}')).toBe("模型余额或额度不足");
    expect(conversionServiceProblem("401 Unauthorized")).toBe("模型的 Key 无法使用");
    expect(conversionServiceProblem("404 model not found")).toBe("所选模型无法使用");
    expect(conversionServiceProblem("fetch failed")).toBeUndefined();
    expect(isTransientImportFailure("fetch failed")).toBe(true);
  });
  it("does not read a page number as a status code", () => {
    expect(isTransientImportFailure("第 500 页原文格式不完整")).toBe(false);
    expect(conversionServiceProblem("第 402 页内容识别未完成，已保留原稿，可继续转换。")).toBeUndefined();
    expect(conversionFailureText("第 502 页内容识别未完成，已保留原稿，可继续转换。")).toBe("第 502 页内容识别未完成，已保留原稿，可继续转换");
  });
  it("takes no number a model wrote for a status code, as the place of a crop's edge", () => {
    const crop = "实际题图核对：figure_2: 裁片右边缘约 x=500–532 处图例被裁掉；裁框 right 边穿过原稿的深色笔画";
    expect(isTransientImportFailure(crop)).toBe(false);
    expect(isTransientImportFailure("图例在 y=429 附近，横坐标：503 处")).toBe(false);
    expect(conversionServiceProblem("裁片上边缘约 y=403、x=404 处带进了正文")).toBeUndefined();
    expect(conversionServiceProblem("约 402 字的材料")).toBeUndefined();
    expect(conversionFailureText(crop)).toBe(crop);
  });
  it("still knows the status codes services answer with", () => {
    for (const message of ["500: Internal Server Error", "Error: 502 Bad Gateway", "Request failed with status code 503", "429 Too Many Requests", "第 3 页未完成：504: Gateway Timeout", "HTTP 408"])
      expect(isTransientImportFailure(message)).toBe(true);
    expect(conversionServiceProblem("403 Forbidden")).toBe("模型的 Key 无法使用");
    expect(conversionServiceProblem("识别失败：404 Not Found")).toBe("所选模型无法使用");
  });
  it("puts what services and programs report in the teacher's words, and keeps what is already written for them", () => {
    expect(conversionFailureText('429: {"error":"too many requests"}')).toBe("模型服务限制了请求速度，进度已保存");
    expect(conversionFailureText("Cannot read properties of undefined")).toBe("中途出错，可继续转换");
    expect(conversionFailureText('400: {"error":"图片过大"}')).toBe("中途出错，可继续转换");
    expect(conversionFailureText("题目还没整理完，进度已保存")).toBe("题目还没整理完，进度已保存");
    expect(conversionFailureText(conversionFailureText("401 Unauthorized"))).toBe("模型的 Key 无法使用，进度已保存");
  });
});
