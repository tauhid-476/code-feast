import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getLibraryProblem,
  listLibrarySectionsSummary,
} from "@/lib/problem-library/catalog";

type ReferencePair = {
  python: string;
  cpp: string;
};

const REFERENCE_SOLUTIONS: Record<string, ReferencePair> = {
  "contains-duplicate": {
    python: `from typing import List

class Solution:
    def hasDuplicate(self, nums: List[int]) -> bool:
        return len(set(nums)) < len(nums)
`,
    cpp: `#include <unordered_set>
#include <vector>
using namespace std;

class Solution {
public:
    bool hasDuplicate(vector<int>& nums) {
        unordered_set<int> seen(nums.begin(), nums.end());
        return seen.size() < nums.size();
    }
};
`,
  },
  "valid-anagram": {
    python: `class Solution:
    def isAnagram(self, s: str, t: str) -> bool:
        return sorted(s) == sorted(t)
`,
    cpp: `#include <algorithm>
#include <string>
using namespace std;

class Solution {
public:
    bool isAnagram(string s, string t) {
        sort(s.begin(), s.end());
        sort(t.begin(), t.end());
        return s == t;
    }
};
`,
  },
  "two-sum": {
    python: `from typing import List

class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, n in enumerate(nums):
            if target - n in seen:
                # Return in reverse order intentionally to verify harness sorts indices.
                return [i, seen[target - n]]
            seen[n] = i
        return []
`,
    cpp: `#include <unordered_map>
#include <vector>
using namespace std;

class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        unordered_map<int, int> seen;
        for (int i = 0; i < static_cast<int>(nums.size()); ++i) {
            int need = target - nums[i];
            if (seen.count(need)) return {i, seen[need]};
            seen[nums[i]] = i;
        }
        return {};
    }
};
`,
  },
  "group-anagrams": {
    python: `from typing import List

class Solution:
    def groupAnagrams(self, strs: List[str]) -> List[List[str]]:
        groups = {}
        for s in strs:
            key = "".join(sorted(s))
            groups.setdefault(key, []).append(s)
        return list(groups.values())
`,
    cpp: `#include <algorithm>
#include <string>
#include <unordered_map>
#include <vector>
using namespace std;

class Solution {
public:
    vector<vector<string>> groupAnagrams(vector<string>& strs) {
        unordered_map<string, vector<string>> groups;
        for (const string& s : strs) {
            string key = s;
            sort(key.begin(), key.end());
            groups[key].push_back(s);
        }
        vector<vector<string>> res;
        for (auto& kv : groups) res.push_back(move(kv.second));
        return res;
    }
};
`,
  },
  "top-k-frequent-elements": {
    python: `from collections import Counter
from typing import List

class Solution:
    def topKFrequent(self, nums: List[int], k: int) -> List[int]:
        counts = Counter(nums)
        return [num for num, _ in counts.most_common(k)]
`,
    cpp: `#include <algorithm>
#include <unordered_map>
#include <vector>
using namespace std;

class Solution {
public:
    vector<int> topKFrequent(vector<int>& nums, int k) {
        unordered_map<int, int> freq;
        for (int n : nums) ++freq[n];
        vector<pair<int, int>> items(freq.begin(), freq.end());
        sort(items.begin(), items.end(), [](const auto& a, const auto& b) {
            return a.second > b.second;
        });
        vector<int> res;
        for (int i = 0; i < k; ++i) res.push_back(items[i].first);
        return res;
    }
};
`,
  },
  "encode-and-decode-strings": {
    python: `from typing import List

class Solution:
    def encode(self, strs: List[str]) -> str:
        return "".join(f"{len(s)}#{s}" for s in strs)

    def decode(self, s: str) -> List[str]:
        res, i = [], 0
        while i < len(s):
            j = s.index("#", i)
            length = int(s[i:j])
            i = j + 1 + length
            res.append(s[j + 1:i])
        return res
`,
    cpp: `#include <string>
#include <vector>
using namespace std;

class Solution {
public:
    string encode(vector<string>& strs) {
        string out;
        for (const string& s : strs) {
            out += to_string(s.size()) + "#" + s;
        }
        return out;
    }

    vector<string> decode(string s) {
        vector<string> res;
        size_t i = 0;
        while (i < s.size()) {
            size_t j = s.find('#', i);
            size_t len = stoul(s.substr(i, j - i));
            i = j + 1 + len;
            res.push_back(s.substr(j + 1, len));
        }
        return res;
    }
};
`,
  },
  "product-of-array-except-self": {
    python: `from typing import List

class Solution:
    def productExceptSelf(self, nums: List[int]) -> List[int]:
        n = len(nums)
        res = [1] * n
        prefix = 1
        for i in range(n):
            res[i] = prefix
            prefix *= nums[i]
        suffix = 1
        for i in range(n - 1, -1, -1):
            res[i] *= suffix
            suffix *= nums[i]
        return res
`,
    cpp: `#include <vector>
using namespace std;

class Solution {
public:
    vector<int> productExceptSelf(vector<int>& nums) {
        int n = static_cast<int>(nums.size());
        vector<int> res(n, 1);
        int prefix = 1;
        for (int i = 0; i < n; ++i) {
            res[i] = prefix;
            prefix *= nums[i];
        }
        int suffix = 1;
        for (int i = n - 1; i >= 0; --i) {
            res[i] *= suffix;
            suffix *= nums[i];
        }
        return res;
    }
};
`,
  },
  "valid-sudoku": {
    python: `from typing import List

class Solution:
    def isValidSudoku(self, board: List[List[str]]) -> bool:
        rows = [set() for _ in range(9)]
        cols = [set() for _ in range(9)]
        boxes = [set() for _ in range(9)]
        for r in range(9):
            for c in range(9):
                val = board[r][c]
                if val == ".":
                    continue
                b = (r // 3) * 3 + (c // 3)
                if val in rows[r] or val in cols[c] or val in boxes[b]:
                    return False
                rows[r].add(val)
                cols[c].add(val)
                boxes[b].add(val)
        return True
`,
    cpp: `#include <unordered_set>
#include <vector>
using namespace std;

class Solution {
public:
    bool isValidSudoku(vector<vector<char>>& board) {
        vector<unordered_set<char>> rows(9), cols(9), boxes(9);
        for (int r = 0; r < 9; ++r) {
            for (int c = 0; c < 9; ++c) {
                char v = board[r][c];
                if (v == '.') continue;
                int b = (r / 3) * 3 + (c / 3);
                if (rows[r].count(v) || cols[c].count(v) || boxes[b].count(v)) return false;
                rows[r].insert(v);
                cols[c].insert(v);
                boxes[b].insert(v);
            }
        }
        return true;
    }
};
`,
  },
  "longest-consecutive-sequence": {
    python: `from typing import List

class Solution:
    def longestConsecutive(self, nums: List[int]) -> int:
        s = set(nums)
        best = 0
        for n in s:
            if n - 1 not in s:
                cur = n
                while cur + 1 in s:
                    cur += 1
                best = max(best, cur - n + 1)
        return best
`,
    cpp: `#include <algorithm>
#include <unordered_set>
#include <vector>
using namespace std;

class Solution {
public:
    int longestConsecutive(vector<int>& nums) {
        unordered_set<int> s(nums.begin(), nums.end());
        int best = 0;
        for (int n : s) {
            if (!s.count(n - 1)) {
                int cur = n;
                while (s.count(cur + 1)) ++cur;
                best = max(best, cur - n + 1);
            }
        }
        return best;
    }
};
`,
  },
};

describe("Arrays & Hashing library verification", () => {
  const sections = listLibrarySectionsSummary();
  const arraysSection = sections.find((s) => s.id === "arrays-and-hashing")!;

  it("bundles every referenced diagram asset across all 18 sections with valid starter/harness structure", () => {
    for (const section of sections) {
      for (const summary of section.problems) {
        const entry = getLibraryProblem(summary.slug)!;
        for (const fig of entry.figures ?? []) {
          const assetPath = path.resolve(
            process.cwd(),
            "src/lib/problem-library/assets",
            entry.slug,
            fig.fileName,
          );
          expect(existsSync(assetPath)).toBe(true);
        }
        expect(entry.statementMd).not.toMatch(/https?:\/\//);
        expect(entry.starters.java.harnessCode).not.toMatch(/^\s*import\s+/m);
        expect(entry.starters.java.harnessCode).toContain("public class Main");
        expect(entry.starters.cpp.harnessCode).toContain("int main()");
      }
    }
  });

  it("executes Python 3 and C++ reference solutions against all 9 problem harnesses", () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "code-feast-lib-"));
    try {
      for (const summary of arraysSection.problems) {
        const entry = getLibraryProblem(summary.slug)!;
        const ref = REFERENCE_SOLUTIONS[entry.slug];
        expect(ref).toBeDefined();

        // Java starter/harness structural checks (no import after class Solution).
        expect(entry.starters.java.starterCode).toContain("class Solution");
        expect(entry.starters.java.harnessCode).not.toMatch(/^\s*import\s+/m);
        expect(entry.starters.java.harnessCode).toContain("public class Main");

        const pyPath = path.join(workDir, `${entry.slug}.py`);
        writeFileSync(
          pyPath,
          `${ref.python}\n${entry.starters.python.harnessCode}`,
        );

        const cppSrcPath = path.join(workDir, `${entry.slug}.cpp`);
        const cppBinPath = path.join(workDir, entry.slug);
        writeFileSync(
          cppSrcPath,
          `${ref.cpp}\n${entry.starters.cpp.harnessCode}`,
        );
        execFileSync("g++", ["-O2", "-std=c++17", "-o", cppBinPath, cppSrcPath]);

        for (const testCase of [...entry.sampleCases, ...(entry.hiddenCases ?? [])]) {
          const pyOut = execFileSync("python3", [pyPath], {
            input: testCase.input,
            encoding: "utf8",
          }).trimEnd();
          expect(pyOut).toBe(testCase.expectedOutput.trimEnd());

          const cppOut = execFileSync(cppBinPath, [], {
            input: testCase.input,
            encoding: "utf8",
          }).trimEnd();
          expect(cppOut).toBe(testCase.expectedOutput.trimEnd());
        }
      }
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
