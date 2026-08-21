export interface MockEmployee {
  employeeId: number;
  employeeCode: string;
  fullName: string;
  machineUserId: string;
}

export const mockEmployees: MockEmployee[] = [
  {
    employeeId: 2,
    employeeCode: "EMP001",
    fullName: "Aayush Doshi",
    machineUserId: "2",
  },

  {
    employeeId: 3,
    employeeCode: "EMP002",
    fullName: "Tanisha",
    machineUserId: "3",
  },
];