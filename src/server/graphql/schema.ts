export const typeDefs = /* GraphQL */ `
  enum LeaveType {
    VACATION
    SICK
  }

  enum RequestStatus {
    PENDING
    APPROVED
    DENIED
    CANCELLED
  }

  type Employee {
    id: ID!
    name: String!
    email: String!
    title: String
    hoursPerDay: Float!
    manager: Employee
    directReports: [Employee!]!
    balances: [Balance!]!
  }

  "booked = ledger total, pending = hours awaiting approval, available = booked - pending"
  type Balance {
    leaveType: LeaveType!
    booked: Float!
    pending: Float!
    available: Float!
  }

  type TimeOffRequest {
    id: ID!
    employee: Employee!
    leaveType: LeaveType!
    startDate: String!
    endDate: String!
    hours: Float!
    reason: String
    status: RequestStatus!
    decidedBy: Employee
    decisionNote: String
    createdAt: String!
  }

  type LedgerEntry {
    id: ID!
    leaveType: LeaveType!
    hours: Float!
    kind: String!
    memo: String
    createdAt: String!
  }

  type Holiday {
    date: String!
    name: String!
  }

  type Notification {
    id: ID!
    title: String!
    body: String!
    createdAt: String!
  }

  type Job {
    id: ID!
    type: String!
    status: String!
    attempts: Int!
    lastError: String
    createdAt: String!
    finishedAt: String
  }

  type Query {
    "The signed-in employee (demo: chosen with the x-demo-user header)"
    me: Employee
    employees: [Employee!]!
    holidays: [Holiday!]!
    myRequests: [TimeOffRequest!]!
    myLedger: [LedgerEntry!]!
    pendingApprovals: [TimeOffRequest!]!
    notifications: [Notification!]!
    recentJobs(limit: Int = 8): [Job!]!
  }

  input SubmitTimeOffInput {
    leaveType: LeaveType!
    startDate: String!
    endDate: String!
    reason: String
  }

  type Mutation {
    submitTimeOff(input: SubmitTimeOffInput!): TimeOffRequest!
    decideTimeOff(id: ID!, approve: Boolean!, note: String): TimeOffRequest!
    cancelTimeOff(id: ID!): TimeOffRequest!
    "Queues the monthly accrual job (YYYY-MM). Safe to run twice."
    runMonthlyAccrual(period: String!): Job!
    "Demo only: restore the sample company"
    resetDemo: Boolean!
  }
`;
