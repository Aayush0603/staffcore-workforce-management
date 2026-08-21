import {
  readIncrementalPunches,
  NormalizedPunch,
} from "./esslIncrementalReader";

interface PunchGroup {
  machineUserId: string;
  workDate: string;
  punches: NormalizedPunch[];
}

function getWorkDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(
    date.getMonth() + 1,
  ).padStart(2, "0");
  const day = String(
    date.getDate(),
  ).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function formatTime(date: Date): string {
  return date.toISOString();
}

async function main() {
  console.log("========================================");
  console.log(
    "eSSL PUNCH PATTERN DIAGNOSTIC",
  );
  console.log("========================================");
  console.log("");

  /*
   * IMPORTANT:
   *
   * No cursor is supplied.
   *
   * Therefore this is a completely read-only
   * inspection of the currently available
   * monthly MDB tables.
   */
  const punches =
    await readIncrementalPunches();

  console.log("");
  console.log(
    "========================================",
  );
  console.log(
    `TOTAL PUNCHES READ: ${punches.length}`,
  );
  console.log(
    "========================================",
  );

  /*
   * Group:
   *
   * machineUserId
   *       +
   * work date
   */
  const groups =
    new Map<string, PunchGroup>();

  for (const punch of punches) {
    const workDate =
      getWorkDate(
        punch.punchTime,
      );

    const key =
      `${punch.machineUserId}|${workDate}`;

    let group =
      groups.get(key);

    if (!group) {
      group = {
        machineUserId:
          punch.machineUserId,

        workDate,

        punches: [],
      };

      groups.set(
        key,
        group,
      );
    }

    group.punches.push(
      punch,
    );
  }

  /*
   * Sort each group chronologically.
   */
  for (const group of groups.values()) {
    group.punches.sort(
      (a, b) =>
        a.punchTime.getTime() -
        b.punchTime.getTime(),
    );
  }

  /*
   * Sort groups by machine user and date.
   */
  const sortedGroups =
    Array.from(
      groups.values(),
    ).sort(
      (a, b) => {
        if (
          a.machineUserId !==
          b.machineUserId
        ) {
          return (
            Number(a.machineUserId) -
            Number(b.machineUserId)
          );
        }

        return a.workDate.localeCompare(
          b.workDate,
        );
      },
    );

  console.log("");
  console.log(
    "========================================",
  );
  console.log(
    "PUNCH PATTERNS",
  );
  console.log(
    "========================================",
  );

  let onePunchDays = 0;
  let oddPunchDays = 0;
  let twoPunchDays = 0;
  let fourPunchDays = 0;
  let otherPunchDays = 0;

  for (const group of sortedGroups) {
    const count =
      group.punches.length;

    if (count === 1) {
      onePunchDays++;
    } else if (count === 2) {
      twoPunchDays++;
    } else if (count === 4) {
      fourPunchDays++;
    } else if (count % 2 !== 0) {
      oddPunchDays++;
    } else {
      otherPunchDays++;
    }

    console.log("");
    console.log(
      "----------------------------------------",
    );

    console.log(
      `Machine User : ${group.machineUserId}`,
    );

    console.log(
      `Work Date    : ${group.workDate}`,
    );

    console.log(
      `Punch Count  : ${count}`,
    );

    console.log(
      "Punch Times:",
    );

    for (
      const punch of group.punches
    ) {
      console.log(
        `  ${formatTime(
          punch.punchTime,
        )} | ` +
          `LogId=${punch.deviceLogId} | ` +
          `Table=${punch.sourceTable}`,
      );
    }

    if (count === 1) {
      console.log(
        "PATTERN: SINGLE PUNCH",
      );
    } else if (count === 2) {
      console.log(
        "PATTERN: TWO PUNCHES",
      );
    } else if (count === 4) {
      console.log(
        "PATTERN: FOUR PUNCHES",
      );
    } else if (count % 2 !== 0) {
      console.log(
        "PATTERN: ODD NUMBER OF PUNCHES",
      );
    } else {
      console.log(
        "PATTERN: OTHER EVEN NUMBER",
      );
    }
  }

  console.log("");
  console.log(
    "========================================",
  );
  console.log(
    "PATTERN SUMMARY",
  );
  console.log(
    "========================================",
  );

  console.log(
    `Employee/date groups : ${sortedGroups.length}`,
  );

  console.log(
    `1 punch             : ${onePunchDays}`,
  );

  console.log(
    `2 punches            : ${twoPunchDays}`,
  );

  console.log(
    `4 punches            : ${fourPunchDays}`,
  );

  console.log(
    `Other odd punches    : ${oddPunchDays}`,
  );

  console.log(
    `Other even punches   : ${otherPunchDays}`,
  );

  console.log("");
  console.log(
    "========================================",
  );
  console.log(
    "DIAGNOSTIC COMPLETE",
  );
  console.log(
    "========================================",
  );
}

main().catch(
  (error) => {
    console.error("");
    console.error(
      "eSSL PUNCH PATTERN DIAGNOSTIC: FAILED",
    );
    console.error(error);
  },
);